// strata_proto_soc — integrated prototype of the Strata weight path.
//
//   PicoRV32 management core (RV32IM) running firmware from on-chip RAM
//     -> programs activations into lamina_gemv
//     -> configures and starts strata_carousel
//   flash_emulator (block RAM holding bit-plane tracks) -> strata_carousel -> lamina_gemv
//     -> results captured into a result RAM the firmware reads back and checks
//
// This is the FPGA/simulation prototype, not the product SoC: same streamer and
// engine RTL, a small management core in place of the XiangShan cluster, and a
// block-RAM flash emulator in place of NAND.
//
// Register map (word addresses, little-endian):
//   0x0000_0000  RAM (RAM_WORDS x 4 bytes, firmware preloaded)
//   0x1000_0000  UART data (W: send byte)      0x1000_0004  UART status (R: bit0 = busy)
//   0x1000_0008  finish (W: bit0 = pass; simulation ends, done/pass pins latch)
//   0x2000_0000  strata_periph: carousel +0x0_0000, NPU +0x1_0000, result RAM +0x2_0000, system +0x3_0000 (see strata_periph.v)
`default_nettype none
module strata_proto_soc #(
    parameter FIRMWARE     = "firmware.hex",
    parameter FLASH_IMAGE  = "flash.hex",
    parameter RAM_WORDS    = 4096,
    parameter ROWS         = 8,
    parameter LANES        = 2,
    parameter CHUNKS       = 16,
    parameter CHUNK_AW     = 4,
    parameter LANE_AW      = 1,
    parameter TRACKS       = 4,
    parameter PAGE_BEATS   = 8,
    parameter NPAGES       = 16,
    parameter RES_AW       = 8,
    parameter CLKS_PER_BIT = 217,      // 115200 baud at 25 MHz
    parameter TERNARY      = 0         // 1: the weight path also carries the rev B ternary path
) (
    input  wire       clk,
    input  wire       rst_n,
    output wire       uart_txd,
    output reg        dbg_char_valid,   // console tap for simulation
    output reg  [7:0] dbg_char,
    output reg        done,
    output reg        pass
);
    // ---------------- CPU
    wire        mem_valid, mem_instr;
    reg         mem_ready;
    wire [31:0] mem_addr, mem_wdata;
    wire [3:0]  mem_wstrb;
    reg  [31:0] io_rdata;
    wire [31:0] bus_rdata;
    picorv32 #(.ENABLE_MUL(1), .ENABLE_DIV(1), .BARREL_SHIFTER(1), .COMPRESSED_ISA(0),
               .PROGADDR_RESET(32'h0000_0000), .STACKADDR(RAM_WORDS * 4)) u_cpu (
        .clk(clk), .resetn(rst_n), .mem_valid(mem_valid), .mem_instr(mem_instr), .mem_ready(mem_ready || per_ready),
        .mem_addr(mem_addr), .mem_wdata(mem_wdata), .mem_wstrb(mem_wstrb), .mem_rdata(bus_rdata),
        .irq(32'd0));

    wire sel_ram = (mem_addr[31:28] == 4'h0);
    wire sel_sys = (mem_addr[31:16] == 16'h1000);
    wire sel_per = (mem_addr[31:18] == 14'h0800);          // 0x2000_0000 .. 0x2003_FFFF: strata_periph
    wire wr      = mem_valid && !mem_ready && (mem_wstrb != 4'b0000);

    // ---------------- RAM
    reg [31:0] ram [0:RAM_WORDS-1];
    initial $readmemh(FIRMWARE, ram);
    reg [31:0] ram_q;
    always @(posedge clk) begin
        ram_q <= ram[mem_addr[31:2] & (RAM_WORDS - 1)];
        if (wr && sel_ram) begin
            if (mem_wstrb[0]) ram[mem_addr[31:2] & (RAM_WORDS - 1)][7:0]   <= mem_wdata[7:0];
            if (mem_wstrb[1]) ram[mem_addr[31:2] & (RAM_WORDS - 1)][15:8]  <= mem_wdata[15:8];
            if (mem_wstrb[2]) ram[mem_addr[31:2] & (RAM_WORDS - 1)][23:16] <= mem_wdata[23:16];
            if (mem_wstrb[3]) ram[mem_addr[31:2] & (RAM_WORDS - 1)][31:24] <= mem_wdata[31:24];
        end
    end

    // ---------------- UART transmitter
    reg [9:0]  tx_shift;
    reg [3:0]  tx_bits;
    reg [15:0] tx_div;
    wire       tx_busy = (tx_bits != 4'd0);
    assign uart_txd = tx_busy ? tx_shift[0] : 1'b1;

    // ---------------- Strata weight path (carousel, flash emulator, NPU, result RAM)
    wire        per_ready;
    wire [31:0] per_rdata;
    strata_periph #(.FLASH_IMAGE(FLASH_IMAGE), .ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS), .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW),
                    .TRACKS(TRACKS), .PAGE_BEATS(PAGE_BEATS), .NPAGES(NPAGES), .RES_AW(RES_AW),
                    .TERNARY(TERNARY)) u_strata (
        .clk(clk), .rst_n(rst_n), .req(mem_valid && sel_per), .we(mem_wstrb != 4'b0000), .addr(mem_addr[17:0]),
        .wdata(mem_wdata), .ready(per_ready), .rdata(per_rdata),
        .irq(), .running());           // the PicoRV32 here is built without interrupts: firmware polls

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            mem_ready <= 1'b0; io_rdata <= 32'd0;
            tx_shift <= 10'h3FF; tx_bits <= 4'd0; tx_div <= 16'd0;
            dbg_char_valid <= 1'b0; dbg_char <= 8'd0; done <= 1'b0; pass <= 1'b0;
        end else begin
            mem_ready <= 1'b0; dbg_char_valid <= 1'b0;

            // UART shifter
            if (tx_busy) begin
                if (tx_div == CLKS_PER_BIT - 1) begin
                    tx_div <= 16'd0; tx_shift <= {1'b1, tx_shift[9:1]}; tx_bits <= tx_bits - 4'd1;
                end else tx_div <= tx_div + 16'd1;
            end

            // RAM and system registers: one-cycle registered response
            if (mem_valid && !mem_ready && !sel_per) begin
                mem_ready <= 1'b1;
                if (sel_sys && wr) begin
                    case (mem_addr[7:0])
                        8'h00: begin tx_shift <= {1'b1, mem_wdata[7:0], 1'b0}; tx_bits <= 4'd10; tx_div <= 16'd0;
                                     dbg_char <= mem_wdata[7:0]; dbg_char_valid <= 1'b1; end
                        8'h08: begin done <= 1'b1; pass <= mem_wdata[0]; end
                        default: ;
                    endcase
                end
            end
            io_rdata <= sel_sys ? {31'd0, tx_busy} : 32'd0;
        end
    end
    assign bus_rdata = sel_ram ? ram_q : sel_per ? per_rdata : io_rdata;
endmodule
`default_nettype wire
