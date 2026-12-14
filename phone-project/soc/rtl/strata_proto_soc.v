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
//   0x2000_0000  carousel: +00 start(W)/status(R: bit0 busy, bit1 done-since-start)
//                +04 planes  +08 chunks  +0C blocks  +10 pages  +14 budget
//                +18 scrub_req(R)/scrub_ack(W)  +20+4t base[t]  +40+4t reads[t](R)
//   0x2001_0000  NPU: +00 trunc_shift  +04 act address {lane[23:16], chunk[15:8], word[3:0]}
//                +08 act data (W: writes the addressed 32-bit activation word)  +0C plane word-sets (R)
//                +10 result blocks captured (R; W clears)
//   0x2002_0000  result RAM (R): word index = block * ROWS*LANES + row*LANES + lane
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
    parameter CLKS_PER_BIT = 217       // 115200 baud at 25 MHz
) (
    input  wire       clk,
    input  wire       rst_n,
    output wire       uart_txd,
    output reg        dbg_char_valid,   // console tap for simulation
    output reg  [7:0] dbg_char,
    output reg        done,
    output reg        pass
);
    localparam PAGE_AW = 20;
    localparam N       = ROWS * LANES;
    localparam BW      = ROWS * 64;

    // ---------------- CPU
    wire        mem_valid, mem_instr;
    reg         mem_ready;
    wire [31:0] mem_addr, mem_wdata;
    wire [3:0]  mem_wstrb;
    reg  [31:0] io_rdata;
    wire [31:0] bus_rdata;
    picorv32 #(.ENABLE_MUL(1), .ENABLE_DIV(1), .BARREL_SHIFTER(1), .COMPRESSED_ISA(0),
               .PROGADDR_RESET(32'h0000_0000), .STACKADDR(RAM_WORDS * 4)) u_cpu (
        .clk(clk), .resetn(rst_n), .mem_valid(mem_valid), .mem_instr(mem_instr), .mem_ready(mem_ready),
        .mem_addr(mem_addr), .mem_wdata(mem_wdata), .mem_wstrb(mem_wstrb), .mem_rdata(bus_rdata),
        .irq(32'd0));

    wire sel_ram = (mem_addr[31:28] == 4'h0);
    wire sel_sys = (mem_addr[31:16] == 16'h1000);
    wire sel_car = (mem_addr[31:16] == 16'h2000);
    wire sel_npu = (mem_addr[31:16] == 16'h2001);
    wire sel_res = (mem_addr[31:16] == 16'h2002);
    wire wr      = mem_valid && !mem_ready && (mem_wstrb != 4'b0000);
    wire rd      = mem_valid && !mem_ready && (mem_wstrb == 4'b0000);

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

    // ---------------- carousel + flash + NPU
    reg  [2:0]  cfg_planes;
    reg  [15:0] cfg_chunks;
    reg  [23:0] cfg_blocks;
    reg  [31:0] cfg_pages, cfg_budget;
    reg  [TRACKS*PAGE_AW-1:0] cfg_base;
    reg         car_start;
    reg  [TRACKS-1:0] scrub_ack;
    wire        car_busy, car_done;
    reg         car_done_sticky;
    wire [TRACKS-1:0]         rd_req, rd_ack, rd_valid, scrub_req;
    wire [TRACKS*PAGE_AW-1:0] rd_page;
    wire [TRACKS*BW-1:0]      rd_data;
    wire [TRACKS*32-1:0]      stat_reads;
    wire        s_valid, s_ready;
    wire [1:0]  s_op;
    wire [BW-1:0] s_data;

    strata_carousel #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW), .FIFO_AW(4)) u_car (
        .clk(clk), .rst_n(rst_n), .cfg_planes(cfg_planes), .cfg_chunks(cfg_chunks), .cfg_blocks(cfg_blocks),
        .cfg_pages(cfg_pages), .cfg_base(cfg_base), .cfg_budget(cfg_budget),
        .start(car_start), .busy(car_busy), .done(car_done),
        .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack), .rd_valid(rd_valid), .rd_data(rd_data),
        .s_valid(s_valid), .s_ready(s_ready), .s_op(s_op), .s_data(s_data),
        .stat_reads(stat_reads), .scrub_req(scrub_req), .scrub_ack(scrub_ack));

    flash_emulator #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW), .NPAGES(NPAGES),
                     .IMAGE(FLASH_IMAGE)) u_flash (
        .clk(clk), .rst_n(rst_n), .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack), .rd_valid(rd_valid), .rd_data(rd_data));

    reg  [2:0]           npu_trunc;
    reg  [23:0]          act_addr;
    reg                  act_we;
    reg  [31:0]          act_wdata;
    wire                 y_valid;
    wire [N*32-1:0]      y_data;
    wire [31:0]          stat_plane_words;
    lamina_gemv #(.ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS), .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW)) u_npu (
        .clk(clk), .rst_n(rst_n), .cfg_trunc_shift(npu_trunc),
        .act_we(act_we), .act_lane(act_addr[16 +: LANE_AW]), .act_chunk(act_addr[8 +: CHUNK_AW]),
        .act_word(act_addr[3:0]), .act_wdata(act_wdata),
        .s_valid(s_valid), .s_ready(s_ready), .s_op(s_op), .s_data(s_data),
        .y_valid(y_valid), .y_data(y_data), .stat_plane_words(stat_plane_words));

    // ---------------- result capture: one block of N words per y_valid, written over N cycles
    reg [31:0]        res_mem [0:(1<<RES_AW)-1];
    reg [31:0]        res_q;
    reg [N*32-1:0]    y_hold;
    reg [RES_AW-1:0]  res_wp;
    reg [7:0]         cap_left;
    reg [15:0]        res_blocks;
    always @(posedge clk) begin
        res_q <= res_mem[mem_addr[2 +: RES_AW]];
        if (cap_left != 8'd0) res_mem[res_wp] <= y_hold[31:0];
    end

    integer i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            mem_ready <= 1'b0; io_rdata <= 32'd0;
            tx_shift <= 10'h3FF; tx_bits <= 4'd0; tx_div <= 16'd0;
            dbg_char_valid <= 1'b0; dbg_char <= 8'd0; done <= 1'b0; pass <= 1'b0;
            cfg_planes <= 3'd1; cfg_chunks <= 16'd1; cfg_blocks <= 24'd1; cfg_pages <= 32'd0; cfg_budget <= 32'hFFFF_FFFF;
            cfg_base <= {TRACKS*PAGE_AW{1'b0}}; car_start <= 1'b0; scrub_ack <= {TRACKS{1'b0}}; car_done_sticky <= 1'b0;
            npu_trunc <= 3'd0; act_addr <= 24'd0; act_we <= 1'b0; act_wdata <= 32'd0;
            y_hold <= {N*32{1'b0}}; res_wp <= {RES_AW{1'b0}}; cap_left <= 8'd0; res_blocks <= 16'd0;
        end else begin
            mem_ready <= 1'b0; dbg_char_valid <= 1'b0; car_start <= 1'b0; act_we <= 1'b0; scrub_ack <= {TRACKS{1'b0}};
            if (car_done) car_done_sticky <= 1'b1;

            // UART shifter
            if (tx_busy) begin
                if (tx_div == CLKS_PER_BIT - 1) begin
                    tx_div <= 16'd0; tx_shift <= {1'b1, tx_shift[9:1]}; tx_bits <= tx_bits - 4'd1;
                end else tx_div <= tx_div + 16'd1;
            end

            // result capture
            if (y_valid) begin
                y_hold <= y_data; cap_left <= N[7:0]; res_blocks <= res_blocks + 16'd1;
            end else if (cap_left != 8'd0) begin
                y_hold <= y_hold >> 32; res_wp <= res_wp + 1'b1; cap_left <= cap_left - 8'd1;
            end

            // bus: one-cycle registered response (RAM and result RAM need the address a cycle early)
            if (mem_valid && !mem_ready) begin
                mem_ready <= 1'b1;
                if (sel_sys && wr) begin
                    case (mem_addr[7:0])
                        8'h00: begin tx_shift <= {1'b1, mem_wdata[7:0], 1'b0}; tx_bits <= 4'd10; tx_div <= 16'd0;
                                     dbg_char <= mem_wdata[7:0]; dbg_char_valid <= 1'b1; end
                        8'h08: begin done <= 1'b1; pass <= mem_wdata[0]; end
                        default: ;
                    endcase
                end
                if (sel_car && wr) begin
                    if (mem_addr[7:0] == 8'h00) begin car_start <= 1'b1; car_done_sticky <= 1'b0; end
                    if (mem_addr[7:0] == 8'h04) cfg_planes <= mem_wdata[2:0];
                    if (mem_addr[7:0] == 8'h08) cfg_chunks <= mem_wdata[15:0];
                    if (mem_addr[7:0] == 8'h0C) cfg_blocks <= mem_wdata[23:0];
                    if (mem_addr[7:0] == 8'h10) cfg_pages  <= mem_wdata;
                    if (mem_addr[7:0] == 8'h14) cfg_budget <= mem_wdata;
                    if (mem_addr[7:0] == 8'h18) scrub_ack  <= mem_wdata[TRACKS-1:0];
                    for (i = 0; i < TRACKS; i = i + 1)
                        if (mem_addr[7:0] == 8'h20 + 4 * i) cfg_base[i*PAGE_AW +: PAGE_AW] <= mem_wdata[PAGE_AW-1:0];
                end
                if (sel_npu && wr) begin
                    if (mem_addr[7:0] == 8'h00) npu_trunc <= mem_wdata[2:0];
                    if (mem_addr[7:0] == 8'h04) act_addr  <= mem_wdata[23:0];
                    if (mem_addr[7:0] == 8'h08) begin act_wdata <= mem_wdata; act_we <= 1'b1; end
                    if (mem_addr[7:0] == 8'h10) begin res_blocks <= 16'd0; res_wp <= {RES_AW{1'b0}}; end
                end
            end
            // registered read mux for I/O registers (valid in the cycle mem_ready is high)
            io_rdata <= 32'd0;
            if (sel_sys) io_rdata <= {31'd0, tx_busy};
            if (sel_car) begin
                if (mem_addr[7:0] == 8'h00) io_rdata <= {30'd0, car_done_sticky, car_busy};
                if (mem_addr[7:0] == 8'h18) io_rdata <= {{(32-TRACKS){1'b0}}, scrub_req};
                for (i = 0; i < TRACKS; i = i + 1)
                    if (mem_addr[7:0] == 8'h40 + 4 * i) io_rdata <= stat_reads[i*32 +: 32];
            end
            if (sel_npu) begin
                if (mem_addr[7:0] == 8'h0C) io_rdata <= stat_plane_words;
                if (mem_addr[7:0] == 8'h10) io_rdata <= {16'd0, res_blocks};
            end
        end
    end
    // RAM and result RAM have their own output registers, which line up with mem_ready
    assign bus_rdata = sel_ram ? ram_q : sel_res ? res_q : io_rdata;
endmodule
`default_nettype wire
