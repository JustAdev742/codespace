// Integrated self-checking testbench: flash model -> strata_carousel -> lamina_gemv.
// Checks, for several consecutive sweeps (tokens):
//   * the NPU results equal the golden integer matrix-vector product;
//   * each active track's pages are read exactly once per sweep and tracks beyond
//     the requested precision are never read (ground truth from the flash model);
//   * the read-disturb counters, scrub request and scrub acknowledge behave.
// Then it aborts sweeps at random moments, every second one in a clock in which a track would raise
// its next page request (found by looking inside the carousel), and checks that
//   * the stream stops at once, `done` is not raised and a start during the drain is refused;
//   * no page is requested after the abort, a request already raised stays up until the
//     flash acknowledges it, and `aborting` falls only when the flash is idle again;
//   * the read-disturb counters equal the flash model's count of pages actually read;
//   * the next sweep is exact (the NPU is reset in between, as the SoC does; activations stay).
`timescale 1ns/1ps
`include "vectors.vh"
`include "carousel.vh"
module tb_carousel;
    localparam ROWS       = `TB_ROWS;
    localparam LANES      = `TB_LANES;
    localparam CHUNKS     = `TB_CHUNKS;
    localparam CHUNK_AW   = `TB_CHUNK_AW;
    localparam LANE_AW    = `TB_LANE_AW;
    localparam N          = ROWS * LANES;
    localparam TRACKS     = `TB_TRACKS;
    localparam PAGE_BEATS = `TB_PAGE_BEATS;
    localparam NPAGES     = `TB_NPAGES;
    localparam PAGE_AW    = 12;
    localparam BW         = ROWS * 64;

    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;

    reg                 act_we = 1'b0;
    reg [LANE_AW-1:0]   act_lane = 0;
    reg [CHUNK_AW-1:0]  act_chunk = 0;
    reg [3:0]           act_word = 0;
    reg [31:0]          act_wdata = 0;

    reg                       start = 1'b0, abort = 1'b0;
    wire                      aborting;
    reg                       npu_clr = 1'b0;      // the SoC resets its datapath on an abort
    reg  [TRACKS-1:0]         scrub_ack = 0;
    reg  [TRACKS*PAGE_AW-1:0] cfg_base = 0;
    wire                      busy, done;
    wire [TRACKS-1:0]         rd_req, rd_ack, rd_valid, scrub_req;
    wire [TRACKS*PAGE_AW-1:0] rd_page;
    wire [TRACKS*BW-1:0]      rd_data;
    wire [TRACKS*32-1:0]      stat_reads;
    wire                      c_valid;
    wire [1:0]                c_op;
    wire [BW-1:0]             c_data;
    reg                       thr = 1'b1;          // random back-pressure on the stream
    always @(negedge clk) thr = (($urandom % 4) != 0);

    strata_carousel #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW),
                      .FIFO_AW(`TB_FIFO_AW)) u_car (
        .clk(clk), .rst_n(rst_n),
        .cfg_planes(3'd`TB_K), .cfg_chunks(16'd`TB_N_CHUNKS), .cfg_blocks(24'd`TB_N_BLOCKS),
        .cfg_pages(32'd`TB_PAGES), .cfg_base(cfg_base), .cfg_budget(32'd`TB_BUDGET),
        .start(start), .abort(abort), .busy(busy), .done(done), .aborting(aborting),
        .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack), .rd_valid(rd_valid), .rd_data(rd_data),
        .s_valid(c_valid), .s_ready(thr), .s_op(c_op), .s_data(c_data),
        .stat_reads(stat_reads), .scrub_req(scrub_req), .scrub_ack(scrub_ack));

    nand_track_model #(.TRACKS(TRACKS), .ROWS(ROWS), .PAGE_BEATS(PAGE_BEATS), .PAGE_AW(PAGE_AW),
                       .NPAGES(NPAGES)) u_nand (
        .clk(clk), .rst_n(rst_n), .rd_req(rd_req), .rd_page(rd_page), .rd_ack(rd_ack),
        .rd_valid(rd_valid), .rd_data(rd_data));

    wire             y_valid;
    wire [N*32-1:0]  y_data;
    wire [31:0]      stat_plane_words;
    wire             npu_ready;
    lamina_gemv #(.ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS), .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW)) u_npu (
        .clk(clk), .rst_n(rst_n && !npu_clr), .cfg_trunc_shift(3'd`TB_TRUNC_SHIFT), .cfg_group_chunks(8'd0),
        .act_we(act_we), .act_lane(act_lane), .act_chunk(act_chunk), .act_word(act_word), .act_wdata(act_wdata),
        .s_valid(c_valid && thr), .s_ready(npu_ready), .s_op(c_op), .s_data(c_data),
        .y_valid(y_valid), .y_data(y_data), .stat_plane_words(stat_plane_words));

    reg [31:0] act_words [0:`TB_N_ACT-1];
    reg [31:0] expect_y  [0:`TB_N_EXPECT-1];

    // ---- result monitor (single writer)
    reg     blk_clr = 1'b0;
    integer blk = 0, mon_errors = 0, checked = 0, n;
    always @(posedge clk) begin
        if (blk_clr) blk <= 0;
        else if (y_valid) begin
            for (n = 0; n < N; n = n + 1)
                if (blk >= `TB_N_BLOCKS || y_data[n*32 +: 32] !== expect_y[blk*N + n]) begin
                    if (mon_errors < 10) $display("MISMATCH block %0d index %0d: got %h expected %h", blk, n, y_data[n*32 +: 32], expect_y[blk*N + n]);
                    mon_errors <= mon_errors + 1;
                end
            checked <= checked + N;
            blk <= blk + 1;
        end
    end

    // ---- flash-side protocol monitors
    reg  [TRACKS-1:0] rd_req_q = 0, rd_ack_q = 0;
    reg               watch = 1'b0;               // high from the clock after an abort until the test moves on
    integer withdrawn = 0, late_requests = 0, late_stream = 0, late_done = 0, m;
    always @(posedge clk) begin
        rd_req_q <= rd_req; rd_ack_q <= rd_ack;
        for (m = 0; m < TRACKS; m = m + 1) begin
            if (rd_req_q[m] && !rd_req[m] && !rd_ack_q[m]) withdrawn <= withdrawn + 1;     // dropped before its acknowledge
            if (watch && rd_req[m] && !rd_req_q[m])        late_requests <= late_requests + 1;
        end
        if (watch && c_valid) late_stream <= late_stream + 1;
        if (watch && done)    late_done   <= late_done + 1;
    end
    // white box: a track that raises its next page request at the coming clock edge unless the abort stops it
    wire [TRACKS-1:0] about_to_request;
    genvar gt;
    generate for (gt = 0; gt < TRACKS; gt = gt + 1) begin : g_peek
        assign about_to_request[gt] = busy && !u_car.g_track[gt].waiting && !u_car.g_track[gt].req_q
                                      && (u_car.g_track[gt].pages_left != 32'd0) && u_car.g_track[gt].room;
    end endgenerate
    function integer model_reads(input integer tr);    // pages of one track the flash model has read so far
        integer j;
        begin
            model_reads = 0;
            for (j = 0; j < NPAGES; j = j + 1) model_reads = model_reads + u_nand.page_reads[tr*NPAGES + j];
        end
    endfunction

    integer i, t, sw, errors, guard, exp_reads, since_scrub;
    integer ab, lim, fin, aborted, finished, idle, aimed;
    integer base_reads [0:TRACKS-1];
    initial begin
        $readmemh("act.mem", act_words);
        $readmemh("expect.mem", expect_y);
        $readmemh("nand.mem", u_nand.mem);
        errors = 0; since_scrub = 0;
        for (t = 0; t < TRACKS; t = t + 1) cfg_base[t*PAGE_AW +: PAGE_AW] = `TB_BASE0 + t;
        repeat (4) @(negedge clk);
        rst_n = 1'b1;
        for (i = 0; i < `TB_N_ACT; i = i + 1) begin
            @(negedge clk);
            act_we = 1'b1; act_lane = i / (CHUNKS * 16); act_chunk = (i / 16) % CHUNKS;
            act_word = i % 16; act_wdata = act_words[i];
        end
        @(negedge clk); act_we = 1'b0;

        for (sw = 1; sw <= `TB_SWEEPS; sw = sw + 1) begin
            @(negedge clk); start = 1'b1; blk_clr = 1'b1;
            @(negedge clk); start = 1'b0; blk_clr = 1'b0;
            guard = 0;
            while (!done && guard < 200000) begin @(negedge clk); guard = guard + 1; end
            repeat (6) @(negedge clk);
            if (guard >= 200000) begin $display("ERROR sweep %0d: no done", sw); errors = errors + 1; end
            if (blk != `TB_N_BLOCKS) begin $display("ERROR sweep %0d: %0d result blocks, expected %0d", sw, blk, `TB_N_BLOCKS); errors = errors + 1; end
            since_scrub = since_scrub + 1;
            for (t = 0; t < TRACKS; t = t + 1) begin
                exp_reads = (t <= `TB_K) ? since_scrub * `TB_PAGES : 0;
                if (stat_reads[t*32 +: 32] !== exp_reads || scrub_req[t] !== (exp_reads >= `TB_BUDGET)) begin
                    $display("ERROR sweep %0d track %0d: reads=%0d (expected %0d) scrub_req=%b", sw, t, stat_reads[t*32 +: 32], exp_reads, scrub_req[t]);
                    errors = errors + 1;
                end
            end
            if (scrub_req != 0) begin                 // firmware would rewrite the extents now
                @(negedge clk); scrub_ack = scrub_req;
                @(negedge clk); scrub_ack = 0;
                @(negedge clk);
                if (scrub_req != 0 || stat_reads != 0) begin $display("ERROR sweep %0d: scrub_ack did not clear", sw); errors = errors + 1; end
                since_scrub = 0;
            end
        end
        // flash ground truth: every page of an active extent read once per sweep, nothing else touched
        for (t = 0; t < TRACKS; t = t + 1)
            for (i = 0; i < NPAGES; i = i + 1) begin
                exp_reads = (t <= `TB_K && i >= `TB_BASE0 + t && i < `TB_BASE0 + t + `TB_PAGES) ? `TB_SWEEPS : 0;
                if (u_nand.page_reads[t*NPAGES + i] != exp_reads) begin
                    if (errors < 20) $display("ERROR track %0d page %0d read %0d times, expected %0d", t, i, u_nand.page_reads[t*NPAGES + i], exp_reads);
                    errors = errors + 1;
                end
            end
        // ---- aborts at random moments: 1..4, 1..16, ... clocks after the start
        aborted = 0; finished = 0; aimed = 0;
        for (t = 0; t < TRACKS; t = t + 1) base_reads[t] = model_reads(t) - stat_reads[t*32 +: 32];
        for (ab = 0; ab < `TB_ABORTS; ab = ab + 1) begin
            @(negedge clk); start = 1'b1; blk_clr = 1'b1;
            @(negedge clk); start = 1'b0; blk_clr = 1'b0;
            lim = 1 + ($urandom % (4 << (2 * (ab % 6))));
            guard = 0; fin = 0;
            if (ab % 4 == 1) lim = 0;                   // aimed at the requests that open the sweep
            while (guard < lim && !fin) begin @(negedge clk); guard = guard + 1; if (done) fin = 1; end
            if (ab % 2 == 1)                            // every second abort lands in a clock that would raise a request
                while (!fin && about_to_request == 0 && guard < lim + 5000) begin @(negedge clk); guard = guard + 1; if (done) fin = 1; end
            if (!fin && about_to_request != 0) aimed = aimed + 1;
            abort = 1'b1;
            @(negedge clk); abort = 1'b0;
            if (fin) begin                              // the sweep had ended: nothing to abort
                finished = finished + 1;
                if (busy !== 1'b0 || aborting !== 1'b0) begin $display("ERROR abort %0d of an idle carousel: busy=%b aborting=%b", ab, busy, aborting); errors = errors + 1; end
                repeat (6) @(negedge clk);
                if (blk != `TB_N_BLOCKS) begin $display("ERROR abort %0d: finished sweep gave %0d result blocks", ab, blk); errors = errors + 1; end
            end else begin
                aborted = aborted + 1;
                if (busy !== 1'b0 || aborting !== 1'b1) begin $display("ERROR abort %0d: busy=%b aborting=%b right after the abort", ab, busy, aborting); errors = errors + 1; end
                watch = 1'b1; start = 1'b1;             // a start during the drain must be refused
                @(negedge clk); start = 1'b0;
                if (busy !== 1'b0) begin $display("ERROR abort %0d: start accepted during the drain", ab); errors = errors + 1; end
                npu_clr = 1'b1;
                @(negedge clk); npu_clr = 1'b0;
                guard = 0;
                while (aborting && guard < 5000) begin @(negedge clk); guard = guard + 1; end
                idle = (rd_req == 0);
                for (t = 0; t < TRACKS; t = t + 1) if (u_nand.st[t] != 0) idle = 0;
                if (aborting || !idle) begin $display("ERROR abort %0d: drain ended=%b with the flash idle=%0d", ab, !aborting, idle); errors = errors + 1; end
                repeat (PAGE_BEATS * 8 + 40) @(negedge clk);        // nothing may follow
                watch = 1'b0;
            end
            for (t = 0; t < TRACKS; t = t + 1)
                if (stat_reads[t*32 +: 32] !== model_reads(t) - base_reads[t]) begin
                    $display("ERROR abort %0d track %0d: counter %0d, flash model read %0d pages", ab, t, stat_reads[t*32 +: 32], model_reads(t) - base_reads[t]);
                    errors = errors + 1;
                end
            if (scrub_req != 0) begin
                @(negedge clk); scrub_ack = scrub_req;
                for (t = 0; t < TRACKS; t = t + 1) if (scrub_req[t]) base_reads[t] = model_reads(t);
                @(negedge clk); scrub_ack = 0;
            end
        end
        if (aimed == 0) begin $display("ERROR no abort landed in a clock that would raise a page request"); errors = errors + 1; end
        if (withdrawn + late_requests + late_stream + late_done != 0) begin
            $display("ERROR after aborts: %0d requests withdrawn, %0d new requests, %0d stream beats, %0d done pulses", withdrawn, late_requests, late_stream, late_done);
            errors = errors + 1;
        end
        // the sweep after the aborts is exact, and nothing outside the active extents was ever read
        @(negedge clk); start = 1'b1; blk_clr = 1'b1;
        @(negedge clk); start = 1'b0; blk_clr = 1'b0;
        guard = 0;
        while (!done && guard < 200000) begin @(negedge clk); guard = guard + 1; end
        repeat (6) @(negedge clk);
        if (guard >= 200000 || blk != `TB_N_BLOCKS) begin $display("ERROR sweep after the aborts: done=%0d, %0d result blocks", guard < 200000, blk); errors = errors + 1; end
        for (t = 0; t < TRACKS; t = t + 1)
            for (i = 0; i < NPAGES; i = i + 1)
                if (!(t <= `TB_K && i >= `TB_BASE0 + t && i < `TB_BASE0 + t + `TB_PAGES) && u_nand.page_reads[t*NPAGES + i] != 0) begin
                    if (errors < 20) $display("ERROR track %0d page %0d outside the active extents was read", t, i);
                    errors = errors + 1;
                end
        errors = errors + mon_errors;
        if (errors == 0)
            $display("TB_RESULT PASS sweeps=%0d results_checked=%0d plane_word_sets=%0d aborted=%0d ended_before_abort=%0d aimed_at_a_request=%0d", `TB_SWEEPS, checked, stat_plane_words, aborted, finished, aimed);
        else
            $display("TB_RESULT FAIL errors=%0d", errors);
        $finish;
    end

    initial begin
        #400000000;
        $display("TB_RESULT FAIL timeout");
        $finish;
    end
endmodule
