// strata_carousel — schedule-driven weight streamer for Tier W of the Strata
// memory architecture (the NAND weight tier).
//
// Purpose
//   A dense transformer reads every weight once per token, always in the same
//   order. The weight store therefore does not need random access, a command
//   queue or a logical-to-physical lookup on the read path: it needs to replay
//   a fixed schedule as fast as the flash delivers pages. This block replays it.
//
// Layout it assumes ("plane-mapped precision")
//   Each weight BIT-PLANE lives in its own physical extent ("track"):
//     track 0     sign plane
//     track i     magnitude plane, most significant first (i = 1..TRACKS-1)
//   Every track holds one ROWS*64-bit word-set ("beat") per 64-column chunk, in
//   sweep order. Streaming with cfg_planes = K reads tracks 0..K only: the pages
//   of the less significant planes are never touched, so reduced precision costs
//   proportionally less flash I/O, energy and read disturb. Tracks can also be
//   given different ECC strength and scrub budgets (decided by the tier firmware).
//
// Read-disturb accounting
//   Because one sweep reads each page of an extent exactly once, the disturb
//   state of a whole extent is one counter (page reads since last rewrite), not
//   a table per block. stat_reads[t] counts them; scrub_req[t] rises at
//   cfg_budget and the tier firmware rewrites the extent (normally while the
//   phone is charging) and pulses scrub_ack[t].
//
// Flash side (per track): rd_req/rd_page/rd_ack requests one page; the page
// then arrives as PAGE_BEATS beats on rd_valid/rd_data. A page is requested
// only when its FIFO has room for all of it, so the flash is never stalled.
// NPU side: the lamina_gemv stream protocol (s_valid/s_ready/s_op/s_data).
//
// Abort
//   `abort` (one clock) ends a sweep that cannot finish: the consumer stalled, or the
//   stream was configured with fewer pages than it needs. The stream to the NPU stops at
//   once and `done` is not raised. The flash side is left in order: a request already
//   raised stays up until it is acknowledged, a page already on its way is taken in full
//   and thrown away, and no new page is requested. `aborting` is high until the last
//   such page has arrived; `start` is refused until then. Every page that was requested
//   was read from the flash, so it counts in stat_reads whether or not it was used.
`default_nettype none
module strata_carousel #(
    parameter TRACKS     = 4,
    parameter ROWS       = 8,
    parameter PAGE_BEATS = 32,
    parameter PAGE_AW    = 20,
    parameter FIFO_AW    = 6       // FIFO depth 2**FIFO_AW must be >= PAGE_BEATS
) (
    input  wire                        clk,
    input  wire                        rst_n,

    input  wire [2:0]                  cfg_planes,   // magnitude planes to stream, 1..TRACKS-1
    input  wire [15:0]                 cfg_chunks,   // 64-column chunks per row block
    input  wire [23:0]                 cfg_blocks,   // row blocks per sweep
    input  wire [31:0]                 cfg_pages,    // flash pages per track per sweep
    input  wire [TRACKS*PAGE_AW-1:0]   cfg_base,     // first page of each track's extent
    input  wire [31:0]                 cfg_budget,   // page reads per extent before scrub

    input  wire                        start,
    input  wire                        abort,
    output reg                         busy,
    output reg                         done,
    output reg                         aborting,

    output wire [TRACKS-1:0]           rd_req,
    output wire [TRACKS*PAGE_AW-1:0]   rd_page,
    input  wire [TRACKS-1:0]           rd_ack,
    input  wire [TRACKS-1:0]           rd_valid,
    input  wire [TRACKS*ROWS*64-1:0]   rd_data,

    output wire                        s_valid,
    input  wire                        s_ready,
    output wire [1:0]                  s_op,
    output wire [ROWS*64-1:0]          s_data,

    output wire [TRACKS*32-1:0]        stat_reads,
    output wire [TRACKS-1:0]           scrub_req,
    input  wire [TRACKS-1:0]           scrub_ack
);
    localparam BW = ROWS * 64;
    localparam [1:0] OP_SIGN = 2'd0, OP_MAG = 2'd1, OP_MAG_LAST = 2'd2, OP_COMMIT = 2'd3;
    localparam [FIFO_AW:0] DEPTH = (1 << FIFO_AW);

    // ---------------- sequencer state
    reg  [2:0]  pl;            // track currently feeding the NPU
    reg  [15:0] chunk;
    reg  [23:0] block;
    reg         commit;        // emitting OP_COMMIT

    wire [TRACKS-1:0]     f_empty;
    wire [TRACKS*BW-1:0]  f_dout;
    wire [TRACKS-1:0]     in_flight;                 // a request raised or a page arriving
    wire                  go      = start && !busy && !aborting;
    wire                  src_ok  = !f_empty[pl];
    wire                  last_pl = (pl == cfg_planes);
    assign s_valid = busy && (commit || src_ok);
    assign s_op    = commit ? OP_COMMIT : (pl == 3'd0) ? OP_SIGN : last_pl ? OP_MAG_LAST : OP_MAG;
    assign s_data  = commit ? {BW{1'b0}} : f_dout[pl*BW +: BW];
    wire   fire    = s_valid && s_ready;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            busy <= 1'b0; done <= 1'b0; pl <= 3'd0; chunk <= 16'd0; block <= 24'd0; commit <= 1'b0;
            aborting <= 1'b0;
        end else begin
            done <= 1'b0;
            if (aborting && !(|in_flight)) aborting <= 1'b0;
            if (go) begin
                busy <= 1'b1; pl <= 3'd0; chunk <= 16'd0; block <= 24'd0; commit <= 1'b0;
            end else if (busy && abort) begin
                busy <= 1'b0; commit <= 1'b0; aborting <= 1'b1;
            end else if (fire) begin
                if (commit) begin
                    commit <= 1'b0;
                    chunk  <= 16'd0;
                    if (block == cfg_blocks - 24'd1) begin
                        busy <= 1'b0;
                        done <= 1'b1;
                    end else begin
                        block <= block + 24'd1;
                    end
                end else if (last_pl) begin
                    pl <= 3'd0;
                    if (chunk == cfg_chunks - 16'd1) commit <= 1'b1;
                    else                             chunk  <= chunk + 16'd1;
                end else begin
                    pl <= pl + 3'd1;
                end
            end
        end
    end

    // ---------------- one fetcher + FIFO per track
    genvar t;
    generate
        for (t = 0; t < TRACKS; t = t + 1) begin : g_track
            wire             active = (t == 0) || (t <= cfg_planes);
            reg  [31:0]      pages_left;
            reg  [PAGE_AW-1:0] page_ptr;
            reg              waiting;      // request issued, page not fully received
            reg              req_q;
            reg  [15:0]      rx;
            reg  [31:0]      reads;
            wire [FIFO_AW:0] count;
            wire             room = (count + PAGE_BEATS <= DEPTH);

            assign rd_req[t]                     = req_q;
            assign in_flight[t]                  = req_q || waiting;
            assign rd_page[t*PAGE_AW +: PAGE_AW] = page_ptr;
            assign stat_reads[t*32 +: 32]        = reads;
            assign scrub_req[t]                  = (reads >= cfg_budget);

            strata_fifo #(.W(BW), .AW(FIFO_AW)) u_fifo (
                .clk(clk), .rst_n(rst_n), .clear(go),
                .push(rd_valid[t] && busy), .din(rd_data[t*BW +: BW]),      // a page that lands during an abort is dropped
                .pop(fire && !commit && (pl == t)),
                .dout(f_dout[t*BW +: BW]), .empty(f_empty[t]), .count(count));

            always @(posedge clk or negedge rst_n) begin
                if (!rst_n) begin
                    pages_left <= 32'd0; page_ptr <= {PAGE_AW{1'b0}}; waiting <= 1'b0;
                    req_q <= 1'b0; rx <= 16'd0; reads <= 32'd0;
                end else begin
                    if (go) begin
                        pages_left <= active ? cfg_pages : 32'd0;
                        page_ptr   <= cfg_base[t*PAGE_AW +: PAGE_AW];
                        waiting    <= 1'b0; req_q <= 1'b0; rx <= 16'd0;
                    end else if (busy || aborting) begin
                        if (busy && !abort && !waiting && !req_q && (pages_left != 32'd0) && room) begin
                            req_q <= 1'b1;
                        end
                        if (req_q && rd_ack[t]) begin
                            req_q      <= 1'b0;
                            waiting    <= 1'b1;
                            pages_left <= pages_left - 32'd1;
                            rx         <= 16'd0;
                        end
                        if (rd_valid[t]) begin
                            rx <= rx + 16'd1;
                            if (rx == PAGE_BEATS - 1) begin
                                waiting  <= 1'b0;
                                page_ptr <= page_ptr + 1'b1;
                            end
                        end
                    end
                    // disturb counter: independent of sweep state
                    if (scrub_ack[t])              reads <= 32'd0;
                    else if (req_q && rd_ack[t])   reads <= reads + 32'd1;
                end
            end
        end
    endgenerate
endmodule
`default_nettype wire
