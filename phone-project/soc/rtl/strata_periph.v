// strata_periph — the Strata weight path as one memory-mapped peripheral:
//   flash_emulator (block RAM holding bit-plane tracks) -> strata_carousel -> lamina_gemv
//   -> results captured into a result RAM, all behind a small register bus.
//
// Used unchanged by the PicoRV32 prototype SoC (soc/rtl/strata_proto_soc.v) and by the
// XiangShan test bench (cpu/sim), so both processors drive the same logic.
//
// Bus: `req` is held with `we`, `addr` and `wdata` stable until `ready` pulses for one
// cycle; `rdata` is valid in that cycle. Register map (offsets from the block's base;
// drivers/include/strata_regs.h):
//   0x0_0000  carousel: +00 start(W)/status(R: bit0 busy, bit1 done-since-start)
//             +04 planes  +08 chunks  +0C blocks  +10 pages  +14 budget
//             +18 scrub_req(R)/scrub_ack(W)  +20+4t base[t]  +40+4t reads[t](R)
//   0x1_0000  NPU: +00 trunc_shift  +04 act address {lane[23:16], chunk[15:8], word[3:0]}
//             +08 act data (W: writes the addressed 32-bit activation word)  +0C plane word-sets (R)
//             +10 result blocks captured (R; W clears)
//   0x2_0000  result RAM (R): word index = block * ROWS*LANES + row*LANES + lane
//   0x3_0000  system: +00 id (R)  +04 capabilities (R: rows[7:0] lanes[15:8] tracks[19:16]
//             activation chunks[27:20] log2 result words[31:28])
//             +08 interrupt enable {scrub, sweep}  +0C interrupt status (R; bit 0 sweep complete,
//             write 1 to clear; bit 1 scrub requested, cleared through the carousel's scrub register)
//             +10 status (R: bit 0 a sweep is running)
//
// "Sweep complete" means the carousel has finished and every result block it produced is in
// the result RAM: the one moment at which software may read the results. `irq` is the OR of
// the enabled status bits (level); `running` lets a simulation host know whether the block
// needs clocks.
`default_nettype none
module strata_periph #(
    parameter FLASH_IMAGE  = "flash.hex",
    parameter ROWS         = 8,
    parameter LANES        = 2,
    parameter CHUNKS       = 16,
    parameter CHUNK_AW     = 4,
    parameter LANE_AW      = 1,
    parameter TRACKS       = 4,
    parameter PAGE_BEATS   = 8,
    parameter NPAGES       = 16,
    parameter RES_AW       = 8
) (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        req,
    input  wire        we,
    input  wire [17:0] addr,
    input  wire [31:0] wdata,
    output reg         ready,
    output wire [31:0] rdata,
    output wire        irq,
    output wire        running
);
    localparam PAGE_AW = 20;
    localparam N       = ROWS * LANES;
    localparam BW      = ROWS * 64;

    wire sel_car = (addr[17:16] == 2'd0);
    wire sel_npu = (addr[17:16] == 2'd1);
    wire sel_res = (addr[17:16] == 2'd2);
    wire sel_sys = (addr[17:16] == 2'd3);
    wire acc     = req && !ready;
    wire wr      = acc && we;
    reg  [31:0] io_rdata;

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

    // ---------------- sweep completion and interrupts
    reg  [1:0] irq_en;
    reg        sweep_run, sweep_evt;
    wire       all_captured = car_done_sticky && (res_blocks == cfg_blocks[15:0]) && (cap_left == 8'd0);
    wire [1:0] irq_status   = {|scrub_req, sweep_evt};
    wire [31:0] caps = {RES_AW[3:0], CHUNKS[7:0], TRACKS[3:0], LANES[7:0], ROWS[7:0]};
    assign irq     = |(irq_status & irq_en);
    assign running = sweep_run;

    always @(posedge clk) begin
        res_q <= res_mem[addr[2 +: RES_AW]];
        if (cap_left != 8'd0) res_mem[res_wp] <= y_hold[31:0];
    end


    integer i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            ready <= 1'b0; io_rdata <= 32'd0;
            cfg_planes <= 3'd1; cfg_chunks <= 16'd1; cfg_blocks <= 24'd1; cfg_pages <= 32'd0; cfg_budget <= 32'hFFFF_FFFF;
            cfg_base <= {TRACKS*PAGE_AW{1'b0}}; car_start <= 1'b0; scrub_ack <= {TRACKS{1'b0}}; car_done_sticky <= 1'b0;
            npu_trunc <= 3'd0; act_addr <= 24'd0; act_we <= 1'b0; act_wdata <= 32'd0;
            y_hold <= {N*32{1'b0}}; res_wp <= {RES_AW{1'b0}}; cap_left <= 8'd0; res_blocks <= 16'd0;
            irq_en <= 2'd0; sweep_run <= 1'b0; sweep_evt <= 1'b0;
        end else begin
            ready <= acc; car_start <= 1'b0; act_we <= 1'b0; scrub_ack <= {TRACKS{1'b0}};
            if (car_done) car_done_sticky <= 1'b1;
            if (sweep_run && all_captured) begin sweep_run <= 1'b0; sweep_evt <= 1'b1; end

            // result capture
            if (y_valid) begin
                y_hold <= y_data; cap_left <= N[7:0]; res_blocks <= res_blocks + 16'd1;
            end else if (cap_left != 8'd0) begin
                y_hold <= y_hold >> 32; res_wp <= res_wp + 1'b1; cap_left <= cap_left - 8'd1;
            end

            if (sel_car && wr) begin
                if (addr[7:0] == 8'h00) begin
                    car_start <= 1'b1; car_done_sticky <= 1'b0; sweep_run <= 1'b1; sweep_evt <= 1'b0;
                end
                if (addr[7:0] == 8'h04) cfg_planes <= wdata[2:0];
                if (addr[7:0] == 8'h08) cfg_chunks <= wdata[15:0];
                if (addr[7:0] == 8'h0C) cfg_blocks <= wdata[23:0];
                if (addr[7:0] == 8'h10) cfg_pages  <= wdata;
                if (addr[7:0] == 8'h14) cfg_budget <= wdata;
                if (addr[7:0] == 8'h18) scrub_ack  <= wdata[TRACKS-1:0];
                for (i = 0; i < TRACKS; i = i + 1)
                    if (addr[7:0] == 8'h20 + 4 * i) cfg_base[i*PAGE_AW +: PAGE_AW] <= wdata[PAGE_AW-1:0];
            end
            if (sel_npu && wr) begin
                if (addr[7:0] == 8'h00) npu_trunc <= wdata[2:0];
                if (addr[7:0] == 8'h04) act_addr  <= wdata[23:0];
                if (addr[7:0] == 8'h08) begin act_wdata <= wdata; act_we <= 1'b1; end
                if (addr[7:0] == 8'h10) begin res_blocks <= 16'd0; res_wp <= {RES_AW{1'b0}}; end
            end
            if (sel_sys && wr) begin
                if (addr[7:0] == 8'h08) irq_en <= wdata[1:0];
                if (addr[7:0] == 8'h0C && wdata[0]) sweep_evt <= 1'b0;
            end
            // registered read mux (valid in the cycle ready is high)
            io_rdata <= 32'd0;
            if (sel_car) begin
                if (addr[7:0] == 8'h00) io_rdata <= {30'd0, car_done_sticky, car_busy};
                if (addr[7:0] == 8'h18) io_rdata <= {{(32-TRACKS){1'b0}}, scrub_req};
                for (i = 0; i < TRACKS; i = i + 1)
                    if (addr[7:0] == 8'h40 + 4 * i) io_rdata <= stat_reads[i*32 +: 32];
            end
            if (sel_npu) begin
                if (addr[7:0] == 8'h0C) io_rdata <= stat_plane_words;
                if (addr[7:0] == 8'h10) io_rdata <= {16'd0, res_blocks};
            end
            if (sel_sys) begin
                if (addr[7:0] == 8'h00) io_rdata <= 32'h5354_5231;          // "STR1"
                if (addr[7:0] == 8'h04) io_rdata <= caps;
                if (addr[7:0] == 8'h08) io_rdata <= {30'd0, irq_en};
                if (addr[7:0] == 8'h0C) io_rdata <= {30'd0, irq_status};
                if (addr[7:0] == 8'h10) io_rdata <= {31'd0, sweep_run};
            end
        end
    end
    // the result RAM has its own output register, which lines up with ready
    assign rdata = sel_res ? res_q : io_rdata;
endmodule
`default_nettype wire
