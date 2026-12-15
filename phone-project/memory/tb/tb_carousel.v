// Integrated self-checking testbench: flash model -> strata_carousel -> lamina_gemv.
// Checks, for several consecutive sweeps (tokens):
//   * the NPU results equal the golden integer matrix-vector product;
//   * each active track's pages are read exactly once per sweep and tracks beyond
//     the requested precision are never read (ground truth from the flash model);
//   * the read-disturb counters, scrub request and scrub acknowledge behave.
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

    reg                       start = 1'b0;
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
        .start(start), .busy(busy), .done(done),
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
        .clk(clk), .rst_n(rst_n), .cfg_trunc_shift(3'd`TB_TRUNC_SHIFT), .cfg_group_chunks(8'd0),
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

    integer i, t, sw, errors, guard, exp_reads, since_scrub;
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
        errors = errors + mon_errors;
        if (errors == 0)
            $display("TB_RESULT PASS sweeps=%0d results_checked=%0d plane_word_sets=%0d", `TB_SWEEPS, checked, stat_plane_words);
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
