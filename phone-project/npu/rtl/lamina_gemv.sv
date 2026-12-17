// lamina_gemv — bit-plane streaming matrix-vector engine ("Lamina" NPU tile).
//
// Purpose
//   y[r][l] = sum_c W[r][c] * x[l][c]   for ROWS rows and LANES activation vectors
//   at once, where W is stored as sign-magnitude BIT-PLANES and arrives as a
//   stream: for each 64-column chunk, one word-set of sign bits followed by the
//   magnitude planes, most significant first.
//
// Why this shape
//   * LLM decode is memory-bound: every weight is read once per token. The
//     engine consumes weights at the rate memory delivers them and never stores
//     them. Activations are small and stay local.
//   * Precision is a property of the stream, not of the hardware. Sending only
//     the top K magnitude planes computes with K-bit magnitudes and moves
//     proportionally fewer bits from memory. cfg_trunc_shift restores the scale.
//   * LANES activation vectors share one pass over the weights. Verifying a
//     speculative token tree of LANES nodes costs one weight sweep, not LANES.
//
// Stream protocol (one word-set per s_valid beat; the engine never stalls)
//   OP_SIGN      s_data = sign bits, 64 per row              starts a chunk
//   OP_MAG       s_data = next magnitude plane (MSB first)
//   OP_MAG_LAST  s_data = last plane sent for this chunk     chunk index + 1
//   OP_COMMIT    publish results, clear accumulators, chunk index <= 0
//
// Scale groups (GROUP_CHUNKS > 0, rev B)
//   Models with one scale per group of 64*GROUP_CHUNKS inputs (Ternary Bonsai: 128) need
//   one partial sum per group, not per row. With GROUP_CHUNKS set, the OP_MAG_LAST that
//   closes a group also publishes the accumulators and clears them, in the same beat, so a
//   group costs no extra beat; the chunk index runs on through the row. OP_COMMIT then ends
//   the row block, and publishes only if a last, incomplete group is pending. The scale
//   multiply happens downstream (npu/rtl/lamina_scale.v). GROUP_CHUNKS = 0 keeps the original
//   behaviour exactly. y_end pulses when OP_COMMIT takes effect, published or not, so the
//   scale stage can check that each row block ended where its group count said.
//   With GROUP_RUNTIME = 1 the group size is the input cfg_group_chunks instead (0 = no
//   groups), so one engine serves bit-plane and ternary sweeps: the prototype SoC's mode
//   register drives it (soc/rtl/strata_periph.v). Change it only between sweeps.
//
// Two pipeline stages: adder trees, then shift-accumulate.
// Written in a conservative subset so Verilator, Icarus and Yosys all accept it.
`default_nettype none
module lamina_gemv #(
    parameter ROWS     = 8,    // rows computed in parallel
    parameter LANES    = 1,    // activation vectors sharing the weight stream
    parameter ACT_W    = 8,    // signed activation width
    parameter CHUNKS   = 16,   // max columns / 64
    parameter ACC_W    = 32,
    parameter CHUNK_AW = 4,    // >= clog2(CHUNKS)
    parameter LANE_AW  = 1,    // >= clog2(LANES), min 1
    parameter GROUP_CHUNKS = 0, // chunks per scale group; 0 = publish only at OP_COMMIT
    parameter GROUP_RUNTIME = 0 // 1: chunks per scale group from cfg_group_chunks
) (
    input  wire                         clk,
    input  wire                         rst_n,

    input  wire  [2:0]                  cfg_trunc_shift,   // planes omitted at the LSB end
    input  wire  [7:0]                  cfg_group_chunks,  // GROUP_RUNTIME = 1: chunks per scale group, 0 = none

    // activation write port: one 32-bit word = 4 activations
    input  wire                         act_we,
    input  wire  [LANE_AW-1:0]          act_lane,
    input  wire  [CHUNK_AW-1:0]         act_chunk,
    input  wire  [3:0]                  act_word,          // which 32-bit slice of the 512
    input  wire  [31:0]                 act_wdata,

    // weight plane stream
    input  wire                         s_valid,
    output wire                         s_ready,
    input  wire  [1:0]                  s_op,
    input  wire  [ROWS*64-1:0]          s_data,

    // results: ROWS*LANES accumulators, y_valid pulses after a commit
    output reg                          y_valid,
    output reg  [ROWS*LANES*ACC_W-1:0]  y_data,
    output reg                          y_end,             // OP_COMMIT took effect this cycle

    output reg  [31:0]                  stat_plane_words   // word-sets consumed
);
    localparam [1:0] OP_SIGN = 2'd0, OP_MAG = 2'd1, OP_MAG_LAST = 2'd2, OP_COMMIT = 2'd3;
    localparam T_W = ACT_W + 7;          // dot64 result width
    localparam P_W = T_W + 7;            // up to 7 magnitude planes
    localparam N   = ROWS * LANES;

    assign s_ready = 1'b1;

    // ---------------------------------------------------------------- activations
    // 16 x 32-bit words per (lane, chunk), all read in parallel. One small memory per
    // (lane, word), CHUNKS deep, declared in the lane loop below: each has one write and one
    // read address, so FPGA tools map it to RAM cells; an SRAM with a registered read in
    // silicon (the chunk index is known early).

    // ---------------------------------------------------------------- stage A
    reg  [CHUNK_AW-1:0] chunk_q;
    reg  [ROWS*64-1:0]  sign_q;
    reg  [7:0]          grp_q;          // chunks done in the current scale group
    localparam [7:0] GROUP_P = GROUP_CHUNKS;
    wire [7:0] grp_n = (GROUP_RUNTIME != 0) ? cfg_group_chunks : GROUP_P;
    wire g_end = (grp_n != 8'd0) && (s_op == OP_MAG_LAST) && (grp_q == grp_n - 8'd1);
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)                              grp_q <= 8'd0;
        else if (s_valid && s_op == OP_COMMIT)   grp_q <= 8'd0;
        else if (s_valid && s_op == OP_MAG_LAST) grp_q <= g_end ? 8'd0 : grp_q + 8'd1;
    end

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            chunk_q <= {CHUNK_AW{1'b0}};
            sign_q  <= {ROWS*64{1'b0}};
        end else if (s_valid) begin
            if (s_op == OP_SIGN)     sign_q  <= s_data;
            if (s_op == OP_MAG_LAST) chunk_q <= chunk_q + 1'b1;
            if (s_op == OP_COMMIT)   chunk_q <= {CHUNK_AW{1'b0}};
        end
    end

    wire [N*T_W-1:0] t_c;
    genvar r, l, k;
    generate
        for (l = 0; l < LANES; l = l + 1) begin : g_lane
            wire [64*ACT_W-1:0] x_l;
            for (k = 0; k < 16; k = k + 1) begin : g_xw
                localparam [LANE_AW-1:0] L_ID = l;
                localparam [3:0]         K_ID = k;
                reg [31:0] act_mem [0:CHUNKS-1];
                always @(posedge clk) begin
                    if (act_we && act_lane == L_ID && act_word == K_ID) act_mem[act_chunk] <= act_wdata;
                end
                assign x_l[k*32 +: 32] = act_mem[chunk_q];
            end
            for (r = 0; r < ROWS; r = r + 1) begin : g_row
                lamina_dot64 #(.ACT_W(ACT_W)) u_dot (
                    .m (s_data[r*64 +: 64]),
                    .s (sign_q[r*64 +: 64]),
                    .x (x_l),
                    .t (t_c[(r*LANES + l)*T_W +: T_W])
                );
            end
        end
    endgenerate

    reg             a_valid;
    reg [1:0]       a_op;
    reg             a_gend;
    reg             dirty;            // group mode: accumulated since the last publish
    reg [N*T_W-1:0] a_t;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            a_valid <= 1'b0;
            a_op    <= OP_SIGN;
            a_gend  <= 1'b0;
        end else begin
            a_valid <= s_valid;
            a_op    <= s_op;
            a_gend  <= s_valid && g_end;
        end
    end
    always @(posedge clk) begin
        if (s_valid) a_t <= t_c;
    end

    // ---------------------------------------------------------------- stage B
    reg  [N*P_W-1:0]   partial;
    reg  [N*ACC_W-1:0] acc;
    wire [N*P_W-1:0]   p_next;
    wire [N*ACC_W-1:0] a_next;
    genvar i;
    generate
        for (i = 0; i < N; i = i + 1) begin : g_acc
            wire signed [T_W-1:0]   t_i = a_t[i*T_W +: T_W];
            wire signed [P_W-1:0]   p_i = partial[i*P_W +: P_W];
            wire signed [P_W-1:0]   pn  = (p_i <<< 1) + t_i;
            wire signed [ACC_W-1:0] pe  = pn;                       // sign-extend
            wire signed [ACC_W-1:0] a_i = acc[i*ACC_W +: ACC_W];
            assign p_next[i*P_W +: P_W]     = pn;
            assign a_next[i*ACC_W +: ACC_W] = a_i + (pe <<< cfg_trunc_shift);
        end
    endgenerate

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            y_valid          <= 1'b0;
            y_end            <= 1'b0;
            y_data           <= {N*ACC_W{1'b0}};
            stat_plane_words <= 32'd0;
            partial          <= {N*P_W{1'b0}};
            acc              <= {N*ACC_W{1'b0}};
            dirty            <= 1'b0;
        end else begin
            y_valid <= 1'b0;
            y_end   <= 1'b0;
            if (a_valid) begin
                case (a_op)
                    OP_SIGN: begin
                        partial <= {N*P_W{1'b0}};
                        stat_plane_words <= stat_plane_words + 32'd1;
                    end
                    OP_MAG: begin
                        partial <= p_next;
                        stat_plane_words <= stat_plane_words + 32'd1;
                    end
                    OP_MAG_LAST: begin
                        acc     <= a_next;
                        partial <= {N*P_W{1'b0}};
                        stat_plane_words <= stat_plane_words + 32'd1;
                        dirty   <= 1'b1;
                        if (a_gend) begin                  // group closes: publish in this beat
                            y_data  <= a_next;
                            y_valid <= 1'b1;
                            acc     <= {N*ACC_W{1'b0}};
                            dirty   <= 1'b0;
                        end
                    end
                    default: begin // OP_COMMIT
                        if (grp_n == 8'd0 || dirty) begin
                            y_data  <= acc;
                            y_valid <= 1'b1;
                        end
                        acc     <= {N*ACC_W{1'b0}};
                        partial <= {N*P_W{1'b0}};
                        dirty   <= 1'b0;
                        y_end   <= 1'b1;
                    end
                endcase
            end
        end
    end
endmodule
`default_nettype wire
