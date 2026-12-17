// strata_periph — the Strata weight path as one memory-mapped peripheral:
//   flash_emulator (block RAM holding bit-plane tracks) -> strata_carousel -> lamina_gemv
//   -> results captured into a result RAM, all behind a small register bus.
// With TERNARY = 1 it also carries the rev B ternary path, chosen per sweep by NPU +14:
//   flash (packed base-3 trits, striped across the tracks) -> strata_carousel -> gearbox to
//   64-byte beats -> strata_trit_unpack -> lamina_gemv in scale-group mode -> lamina_scale
//   (FP16 group scales, one FP32 rounding) -> result RAM (FP32 bit patterns).
//
// Used unchanged by the PicoRV32 prototype SoC (soc/rtl/strata_proto_soc.v) and by the
// XiangShan test bench (cpu/sim), so both processors drive the same logic.
//
// Bus: `req` is held with `we`, `addr` and `wdata` stable until `ready` pulses for one
// cycle; `rdata` is valid in that cycle. Register map (offsets from the block's base;
// drivers/include/strata_regs.h):
//   0x0_0000  carousel: +00 start(W; ignored while a sweep is running or an abort is in
//             progress)/status(R: bit0 busy, bit1 done-since-start)
//             +04 planes  +08 chunks  +0C blocks  +10 pages  +14 budget
//             +18 scrub_req(R)/scrub_ack(W)  +20+4t base[t]  +40+4t reads[t](R)
//   0x1_0000  NPU: +00 trunc_shift  +04 act address {lane[23:16], chunk[15:8], word[3:0]}
//             +08 act data (W: writes the addressed 32-bit activation word)  +0C plane word-sets (R)
//             +10 result blocks captured (R; W clears)
//             TERNARY builds: +14 mode (bit 0: ternary sweeps)  +18 trit chunks per row block
//             +1C trit row blocks per sweep  +20 chunks per scale group  +24 scale groups per
//             row block minus one  +28 scale command (W: bit 16 publishes bank [8], else writes
//             the staged word to bank [8], group [7:0])  +2C scale status (R: [1:0] banks busy,
//             [12:8] error flags)  +30 bad trit bytes (R)  +40+4k staged scale word k (row r's
//             FP16 scale in bits [16r +: 16] of the ROWS*16-bit word)
//   0x2_0000  result RAM (R): word index = block * ROWS*LANES + row*LANES + lane (FP32 in
//             ternary sweeps)
//   0x3_0000  system: +00 id (R)  +04 capabilities (R: rows[7:0] lanes[15:8] tracks[19:16]
//             activation chunks[27:20] log2 result words[31:28])
//             +08 interrupt enable {scale bank free, scrub, sweep}  +0C interrupt status (R; bit 0
//             sweep complete, write 1 to clear; bit 1 scrub requested, cleared through the
//             carousel's scrub register; bit 2 a scale bank became free, write 1 to clear)
//             +10 status (R: bit 0 a sweep is running, bit 1 an abort is in progress)
//             +14 capabilities 2 (R: bit 0 ternary path, bit 1 abort, bit 2 row-block gate and
//             scale-bank interrupt, [15:8] scale units, [19:16] log2 groups)
//             +18 control (W: bit 0 aborts the sweep)
//
// "Sweep complete" means the carousel has finished and every result block it produced is in
// the result RAM: the one moment at which software may read the results. `irq` is the OR of
// the enabled status bits (level); `running` lets a simulation host know whether the block
// needs clocks: it is high while a sweep runs and until an abort is over. An event that arrives
// in the clock in which software clears its status bit is kept.
//
// Abort (system +18 bit 0) is how software gets the block back when a sweep cannot finish, for
// instance one programmed with fewer pages than its stream needs. The carousel stops and takes
// in the pages already requested (strata_carousel.v); Lamina, the unpacker and the scale stage
// are held in reset meanwhile, which also empties the scale banks and clears their error
// flags; result capture, the sweep-complete and bank-free events and status bit 0 are cleared.
// Status bit 1 is high until all of that is over, and a start is ignored while it is.
// Activations, the configuration registers and the read-disturb counters keep their values.
//
// Row-block gate (TERNARY builds). The scale stage has two banks and takes them in turn, one
// per row block. A row block enters Lamina only once the bank it will take has been published
// since the last block that used that bank entered, so a sweep may hold any number of row
// blocks: software refills a bank when interrupt status bit 2 says one has become free, and
// if it is late the stream waits at the block boundary instead of using stale scales.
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
    parameter RES_AW       = 8,
    parameter TERNARY      = 0,        // 1: include the rev B ternary path
    parameter SC_NG_BITS   = 3         // ternary: at most 2^SC_NG_BITS scale groups per row block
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
    // ternary sizing: scale units so a group takes <= 4 cycles (the fastest a group can arrive),
    // result RAM in as many banks so a scale-stage beat is written in one cycle
    localparam SC_MACS   = (TERNARY != 0 && N >= 4) ? N / 4 : 1;
    localparam SC_NSTEP  = N / SC_MACS;
    localparam SC_STEPAW = (SC_NSTEP > 2) ? $clog2(SC_NSTEP) : 1;
    localparam MB        = (SC_MACS > 1) ? $clog2(SC_MACS) : 0;
    localparam NB        = 1 << MB;
    localparam GEAR      = (BW >= 512) ? 1 : 512 / BW;      // carousel beats per 64-byte unpacker beat
    localparam SCW       = (ROWS * 16 + 31) / 32;           // 32-bit words in one scale-bank word
    // The ternary datapath needs ROWS*64 bits to fill a 64-byte unpacker beat in a whole number
    // of carousel beats, and the scale units to split ROWS*LANES into at most four steps with
    // one result bank each: true for power-of-two ROWS up to 8 and power-of-two LANES. Any other
    // size stops elaboration here, on a module that does not exist, instead of building wrong.
    generate if (TERNARY != 0 && (BW > 512 || GEAR * BW != 512 || SC_MACS * SC_NSTEP != N || NB != SC_MACS || SC_NSTEP > 4))
    begin : g_bad_size
        strata_periph_ternary_needs_power_of_two_rows_up_to_8_and_power_of_two_lanes u_stop ();
    end endgenerate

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
    reg         car_start, car_abort;
    reg  [TRACKS-1:0] scrub_ack;
    wire        car_busy, car_done, car_aborting;
    // datapath reset: Lamina, the unpacker, the scale stage and the row-block gate. Low at power-on
    // and from an abort until the carousel has taken in its last page; a register, so glitch-free.
    // dp_held is the same value for use as data, so that the reset net feeds reset pins only.
    reg         dp_rst_n, dp_held;
    always @(posedge clk or negedge rst_n)
        if (!rst_n) begin dp_rst_n <= 1'b0; dp_held <= 1'b1; end
        else        begin dp_rst_n <= !(car_abort || car_aborting); dp_held <= car_abort || car_aborting; end
    wire        abort_busy = car_abort || car_aborting || dp_held;
    reg         car_done_sticky;
    wire [TRACKS-1:0]         rd_req, rd_ack, rd_valid, scrub_req;
    wire [TRACKS*PAGE_AW-1:0] rd_page;
    wire [TRACKS*BW-1:0]      rd_data;
    wire [TRACKS*32-1:0]      stat_reads;
    wire        s_valid, s_ready;
    wire [1:0]  s_op;
    wire [BW-1:0] s_data;
    wire        n_valid, n_ready;          // Lamina's stream input
    wire        m_ready;                   // the register in front of Lamina can take a beat
    wire [1:0]  n_op;
    wire [BW-1:0] n_data;

    strata_carousel #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW), .FIFO_AW(4)) u_car (
        .clk(clk), .rst_n(rst_n), .cfg_planes(cfg_planes), .cfg_chunks(cfg_chunks), .cfg_blocks(cfg_blocks),
        .cfg_pages(cfg_pages), .cfg_base(cfg_base), .cfg_budget(cfg_budget),
        .start(car_start), .abort(car_abort), .busy(car_busy), .done(car_done), .aborting(car_aborting),
        .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack), .rd_valid(rd_valid), .rd_data(rd_data),
        .s_valid(s_valid), .s_ready(s_ready), .s_op(s_op), .s_data(s_data),
        .stat_reads(stat_reads), .scrub_req(scrub_req), .scrub_ack(scrub_ack));

    flash_emulator #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW), .NPAGES(NPAGES),
                     .IMAGE(FLASH_IMAGE)) u_flash (
        .clk(clk), .rst_n(rst_n), .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack), .rd_valid(rd_valid), .rd_data(rd_data));

    reg  [2:0]           npu_trunc;
    reg                  npu_mode;            // ternary sweeps (TERNARY builds)
    wire                 tmode = (TERNARY != 0) && npu_mode;
    reg  [15:0]          trit_chunks;
    reg  [23:0]          trit_blocks;
    reg  [7:0]           grp_chunks;
    reg  [SC_NG_BITS-1:0] sc_ngm1, sc_group;
    reg  [SCW*32-1:0]    sc_stage;
    reg                  sc_we, sc_pub, sc_bank;
    wire                 y_end;
    reg  [23:0]          act_addr;
    reg                  act_we;
    reg  [31:0]          act_wdata;
    wire                 y_valid;
    wire [N*32-1:0]      y_data;
    wire [31:0]          stat_plane_words;
    lamina_gemv #(.ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS), .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW),
                  .GROUP_RUNTIME(1)) u_npu (
        .clk(clk), .rst_n(dp_rst_n), .cfg_trunc_shift(npu_trunc), .cfg_group_chunks(tmode ? grp_chunks : 8'd0),
        .act_we(act_we), .act_lane(act_addr[16 +: LANE_AW]), .act_chunk(act_addr[8 +: CHUNK_AW]),
        .act_word(act_addr[3:0]), .act_wdata(act_wdata),
        .s_valid(n_valid), .s_ready(n_ready), .s_op(n_op), .s_data(n_data),
        .y_valid(y_valid), .y_data(y_data), .y_end(y_end), .stat_plane_words(stat_plane_words));

    // ---------------- rev B ternary path (TERNARY builds): carousel -> gearbox -> trit unpacker
    // -> Lamina in scale-group mode -> FP16 scale stage -> result RAM, all banks at once.
    // The packed stream is striped across the tracks beat by beat (the carousel's round-robin
    // order), one carousel "block" per sweep; beats after the unpacker has what it needs are
    // padding and are drained.
    wire              t_valid, t_car_ready, t_done;
    wire [1:0]        t_op;
    wire [BW-1:0]     t_data;
    wire [31:0]       t_bad;
    wire [1:0]        t_sc_busy;
    wire [4:0]        t_err;
    wire              t_z_valid, t_z_last;
    wire [SC_MACS*32-1:0] t_z_data;
    wire              gate_hold;             // the next row block's scale bank is not published yet
    generate if (TERNARY != 0) begin : g_tern
        wire         u_in_valid, u_in_ready, u_busy;
        wire [511:0] u_in_data;
        wire         car_commit = (s_op == 2'd3);
        wire         car_take   = tmode && s_valid && !car_commit && !t_done;   // a data beat for the unpacker
        if (GEAR == 1) begin : g_gear1
            assign u_in_valid  = car_take;
            assign u_in_data   = s_data;
            assign t_car_ready = car_commit || t_done || u_in_ready;
        end else begin : g_gearn
            reg [$clog2(GEAR)-1:0] gcnt;          // carousel beats already held for this unpacker beat
            reg [(GEAR-1)*BW-1:0]  gbuf;
            wire glast = (gcnt == GEAR - 1);
            assign u_in_valid  = car_take && glast;
            assign u_in_data   = {s_data, gbuf};
            assign t_car_ready = car_commit || t_done || !glast || u_in_ready;
            always @(posedge clk or negedge dp_rst_n)
                if (!dp_rst_n)                    gcnt <= 0;
                else if (car_start)               gcnt <= 0;
                else if (car_take && t_car_ready) gcnt <= glast ? 0 : gcnt + 1'b1;
            always @(posedge clk)
                if (car_take && !glast) gbuf[gcnt*BW +: BW] <= s_data;
        end
        strata_trit_unpack #(.ROWS(ROWS), .IN_BYTES(64)) u_unpack (
            .clk(clk), .rst_n(dp_rst_n), .cfg_chunks(trit_chunks), .cfg_blocks(trit_blocks), .start(car_start && tmode),
            .busy(u_busy), .done(t_done), .in_valid(u_in_valid), .in_ready(u_in_ready), .in_data(u_in_data),
            .s_valid(t_valid), .s_ready(tmode && m_ready && !gate_hold), .s_op(t_op), .s_data(t_data), .stat_bad_bytes(t_bad));
        lamina_scale #(.ROWS(ROWS), .LANES(LANES), .IN_W(32), .NG_BITS(SC_NG_BITS), .MACS(SC_MACS), .STEP_AW(SC_STEPAW)) u_scale (
            .clk(clk), .rst_n(dp_rst_n), .sc_we(sc_we), .sc_bank(sc_bank), .sc_group(sc_group), .sc_wdata(sc_stage[ROWS*16-1:0]),
            .sc_publish(sc_pub), .sc_ngroups_m1(sc_ngm1), .sc_busy(t_sc_busy),
            .y_valid(y_valid && tmode), .y_end(y_end && tmode), .y_data(y_data),
            .z_valid(t_z_valid), .z_step(), .z_last(t_z_last), .z_data(t_z_data), .err(t_err), .stat_blocks());

        // row-block gate: in_bank follows the scale stage's own order (banks 0, 1, 0, 1 across sweeps)
        reg        in_bank, in_block;          // bank of the next block to enter; a block is passing
        reg  [1:0] sc_token;                   // bank published for a block that has not entered yet
        wire       t_fire = t_valid && tmode && m_ready && !gate_hold;
        assign gate_hold = tmode && !in_block && !sc_token[in_bank];
        always @(posedge clk or negedge dp_rst_n)
            if (!dp_rst_n) begin
                in_bank <= 1'b0; in_block <= 1'b0; sc_token <= 2'b00;
            end else begin
                if (sc_pub && !t_sc_busy[sc_bank]) sc_token[sc_bank] <= 1'b1;      // the publish the scale stage accepts
                if (t_fire) begin
                    if (!in_block) sc_token[in_bank] <= 1'b0;
                    in_block <= (t_op != 2'd3);
                    if (t_op == 2'd3) in_bank <= ~in_bank;
                end
            end
    end else begin : g_no_tern
        assign gate_hold = 1'b0;
        assign t_valid = 1'b0; assign t_op = 2'd0; assign t_data = {BW{1'b0}}; assign t_car_ready = 1'b0;
        assign t_done = 1'b0; assign t_bad = 32'd0; assign t_sc_busy = 2'd0; assign t_err = 5'd0;
        assign t_z_valid = 1'b0; assign t_z_last = 1'b0; assign t_z_data = {SC_MACS*32{1'b0}};
    end endgenerate

    // Lamina's stream: from the carousel (bit-plane weights) or from the unpacker, through one pipeline
    // register. Without it the carousel FIFO's read, the two stream multiplexers and Lamina's adder tree
    // were one clock path (40.5 ns at 8 rows on the ECP5-85F). The register takes a beat whenever it is
    // empty or Lamina takes the beat it holds, so the stream still moves a beat per clock; the datapath
    // reset of an abort empties it.
    wire          m_valid = tmode ? (t_valid && !gate_hold) : s_valid;
    reg           p_valid;
    reg  [1:0]    p_op;
    reg  [BW-1:0] p_data;
    assign m_ready = !p_valid || n_ready;
    always @(posedge clk or negedge dp_rst_n)
        if (!dp_rst_n) begin
            p_valid <= 1'b0; p_op <= 2'd0; p_data <= {BW{1'b0}};
        end else if (m_ready) begin
            p_valid <= m_valid;
            if (m_valid) begin p_op <= tmode ? t_op : s_op; p_data <= tmode ? t_data : s_data; end
        end
    assign n_valid = p_valid;
    assign n_op    = p_op;
    assign n_data  = p_data;
    assign s_ready = tmode ? t_car_ready : m_ready;

    // ---------------- result capture: one block of N words per y_valid, written over N cycles
    reg [31:0]        res_q;
    reg [7:0]         res_bsel;
    reg [RES_AW-1:0]  zrow;              // ternary: result rows (one per scale-stage beat) written
    reg [N*32-1:0]    y_hold;
    reg [RES_AW-1:0]  res_wp;
    reg [7:0]         cap_left;
    reg [15:0]        res_blocks;

    // ---------------- sweep completion and interrupts
    reg  [2:0] irq_en;
    reg        sweep_run, sweep_evt, bank_evt;
    reg  [1:0] sc_busy_q;
    wire       all_captured = tmode ? (car_done_sticky && t_done && (res_blocks == trit_blocks[15:0]))
                                    : (car_done_sticky && (res_blocks == cfg_blocks[15:0]) && (cap_left == 8'd0));
    wire [2:0] irq_status   = {bank_evt, |scrub_req, sweep_evt};
    wire [31:0] caps = {RES_AW[3:0], CHUNKS[7:0], TRACKS[3:0], LANES[7:0], ROWS[7:0]};
    localparam [7:0] SC_MACS8 = SC_MACS;
    localparam [3:0] SC_NGB4  = SC_NG_BITS;
    wire [31:0] caps2 = {12'd0, SC_NGB4, SC_MACS8, 5'd0, (TERNARY != 0), 1'b1, (TERNARY != 0)};
    assign irq     = |(irq_status & irq_en);
    assign running = sweep_run || abort_busy;

    // NB banks; word i lives in bank i % NB, row i / NB. Bit-plane sweeps write one word a cycle,
    // ternary sweeps one scale-stage beat (NB words) a cycle.
    wire [NB*32-1:0] bank_q;
    genvar bj;
    generate for (bj = 0; bj < NB; bj = bj + 1) begin : g_res
        reg [31:0] mem [0:(1 << (RES_AW - MB)) - 1];
        reg [31:0] q;
        wire               w_en  = tmode ? t_z_valid : ((cap_left != 8'd0) && ((res_wp & (NB - 1)) == bj));
        wire [RES_AW-1:0]  w_row = tmode ? zrow : (res_wp >> MB);
        wire [31:0]        w_dat = tmode ? t_z_data[bj*32 +: 32] : y_hold[31:0];
        always @(posedge clk) begin
            q <= mem[addr[2 + MB +: RES_AW - MB]];
            if (w_en) mem[w_row[RES_AW-MB-1:0]] <= w_dat;
        end
        assign bank_q[bj*32 +: 32] = q;
    end endgenerate
    always @(posedge clk) res_bsel <= addr[9:2] & (NB - 1);
    always @(*) res_q = bank_q[res_bsel*32 +: 32];


    integer i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            ready <= 1'b0; io_rdata <= 32'd0;
            cfg_planes <= 3'd1; cfg_chunks <= 16'd1; cfg_blocks <= 24'd1; cfg_pages <= 32'd0; cfg_budget <= 32'hFFFF_FFFF;
            cfg_base <= {TRACKS*PAGE_AW{1'b0}}; car_start <= 1'b0; car_abort <= 1'b0; scrub_ack <= {TRACKS{1'b0}}; car_done_sticky <= 1'b0;
            npu_trunc <= 3'd0; act_addr <= 24'd0; act_we <= 1'b0; act_wdata <= 32'd0;
            npu_mode <= 1'b0; trit_chunks <= 16'd1; trit_blocks <= 24'd1; grp_chunks <= 8'd2;
            sc_ngm1 <= {SC_NG_BITS{1'b0}}; sc_group <= {SC_NG_BITS{1'b0}}; sc_stage <= {SCW*32{1'b0}};
            sc_we <= 1'b0; sc_pub <= 1'b0; sc_bank <= 1'b0; zrow <= {RES_AW{1'b0}};
            y_hold <= {N*32{1'b0}}; res_wp <= {RES_AW{1'b0}}; cap_left <= 8'd0; res_blocks <= 16'd0;
            irq_en <= 3'd0; sweep_run <= 1'b0; sweep_evt <= 1'b0; bank_evt <= 1'b0; sc_busy_q <= 2'b00;
        end else begin
            ready <= acc; car_start <= 1'b0; car_abort <= 1'b0; act_we <= 1'b0; scrub_ack <= {TRACKS{1'b0}};
            sc_we <= 1'b0; sc_pub <= 1'b0;
            if (car_done) car_done_sticky <= 1'b1;
            sc_busy_q <= t_sc_busy;

            // result capture: bit-plane sweeps shift each block out a word a cycle; ternary
            // sweeps write each scale-stage beat at once
            if (y_valid && !tmode) begin
                y_hold <= y_data; cap_left <= N[7:0]; res_blocks <= res_blocks + 16'd1;
            end else if (cap_left != 8'd0) begin
                y_hold <= y_hold >> 32; res_wp <= res_wp + 1'b1; cap_left <= cap_left - 8'd1;
            end
            if (tmode && t_z_valid) begin
                zrow <= zrow + 1'b1;
                if (t_z_last) res_blocks <= res_blocks + 16'd1;
            end

            if (sel_car && wr) begin
                if (addr[7:0] == 8'h00 && !abort_busy && !sweep_run) begin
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
                if (addr[7:0] == 8'h10) begin res_blocks <= 16'd0; res_wp <= {RES_AW{1'b0}}; zrow <= {RES_AW{1'b0}}; end
                if (TERNARY != 0) begin
                    if (addr[7:0] == 8'h14) npu_mode    <= wdata[0];
                    if (addr[7:0] == 8'h18) trit_chunks <= wdata[15:0];
                    if (addr[7:0] == 8'h1C) trit_blocks <= wdata[23:0];
                    if (addr[7:0] == 8'h20) grp_chunks  <= wdata[7:0];
                    if (addr[7:0] == 8'h24) sc_ngm1     <= wdata[SC_NG_BITS-1:0];
                    if (addr[7:0] == 8'h28) begin
                        sc_bank <= wdata[8];
                        if (wdata[16]) sc_pub <= 1'b1;
                        else begin sc_group <= wdata[SC_NG_BITS-1:0]; sc_we <= 1'b1; end
                    end
                    for (i = 0; i < SCW; i = i + 1)
                        if (addr[7:0] == 8'h40 + 4 * i) sc_stage[i*32 +: 32] <= wdata;
                end
            end
            if (sel_sys && wr) begin
                if (addr[7:0] == 8'h08) irq_en <= wdata[2:0];
                if (addr[7:0] == 8'h0C && wdata[0]) sweep_evt <= 1'b0;
                if (addr[7:0] == 8'h0C && wdata[2]) bank_evt  <= 1'b0;
                if (addr[7:0] == 8'h18 && wdata[0]) car_abort <= 1'b1;
            end
            // events: after the register writes, so that one arriving in the clock of its own clear is kept
            if (sweep_run && all_captured) begin sweep_run <= 1'b0; sweep_evt <= 1'b1; end
            if (|(sc_busy_q & ~t_sc_busy)) bank_evt <= 1'b1;      // a row block has left the scale stage
            // an abort ends the sweep here too; last, so that it wins over a result arriving in the same clock
            if (car_abort || dp_held) begin
                cap_left <= 8'd0; res_blocks <= 16'd0; res_wp <= {RES_AW{1'b0}}; zrow <= {RES_AW{1'b0}};
                car_done_sticky <= 1'b0; sweep_run <= 1'b0; sweep_evt <= 1'b0; bank_evt <= 1'b0;
                car_start <= 1'b0;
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
                if (addr[7:0] == 8'h14) io_rdata <= {31'd0, tmode};
                if (addr[7:0] == 8'h2C) io_rdata <= {19'd0, t_err, 6'd0, t_sc_busy};
                if (addr[7:0] == 8'h30) io_rdata <= t_bad;
            end
            if (sel_sys) begin
                if (addr[7:0] == 8'h00) io_rdata <= 32'h5354_5231;          // "STR1"
                if (addr[7:0] == 8'h04) io_rdata <= caps;
                if (addr[7:0] == 8'h08) io_rdata <= {29'd0, irq_en};
                if (addr[7:0] == 8'h0C) io_rdata <= {29'd0, irq_status};
                if (addr[7:0] == 8'h10) io_rdata <= {30'd0, abort_busy, sweep_run};
                if (addr[7:0] == 8'h14) io_rdata <= caps2;
            end
        end
    end
    // the result RAM has its own output register, which lines up with ready
    assign rdata = sel_res ? res_q : io_rdata;
endmodule
`default_nettype wire
