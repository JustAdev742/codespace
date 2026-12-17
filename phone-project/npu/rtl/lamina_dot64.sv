// lamina_dot64 — one bit-plane partial dot product over 64 columns.
//
// Computes  t = sum_j  m[j] * (s[j] ? -x[j] : x[j])
// where m is one magnitude bit-plane of 64 weights, s their sign bits and x the
// 64 signed activations. There is no multiplier: a weight bit only gates an
// activation into an adder tree. This is the whole arithmetic core of the NPU's
// GEMV path; precision is set by how many planes are streamed through it.
//
// Two implementations, selected by SINGLE_TREE:
//   1 (default)  One balanced tree. A negative term is -x = ~x + 1, so each leaf is
//                the activation conditionally inverted and gated, and the "+1"s are
//                collected as a population count of (m & s) added once at the root.
//                Adders grow by one bit per level (lamina_addlvl).
//   0            The original form: one chain for positive terms, one for negative,
//                subtracted at the root. Kept as the reference the default is
//                checked against (npu/tb/tb_dot64_equiv.v) and for the area
//                comparison in verification/results/synthesis.json.
//
// Purely combinational. Range: |t| <= 64 * 2^(ACT_W-1), so ACT_W+7 bits signed.
`default_nettype none

// One level of a balanced adder tree: 2N inputs of W bits -> N sums of W+1 bits.
module lamina_addlvl #(
    parameter N       = 32,
    parameter W       = 8,
    parameter SIGNED_ = 1     // 1: operands are two's complement; 0: unsigned
) (
    input  wire [2*N*W-1:0]   d,
    output wire [N*(W+1)-1:0] q
);
    genvar i;
    generate
        for (i = 0; i < N; i = i + 1) begin : g_add
            wire [W-1:0] a = d[(2*i)*W     +: W];
            wire [W-1:0] b = d[(2*i + 1)*W +: W];
            wire         ax = SIGNED_ ? a[W-1] : 1'b0;      // extension bit
            wire         bx = SIGNED_ ? b[W-1] : 1'b0;
            assign q[i*(W+1) +: W+1] = {ax, a} + {bx, b};
        end
    endgenerate
endmodule

module lamina_dot64 #(
    parameter ACT_W       = 8,
    parameter SINGLE_TREE = 1
) (
    input  wire  [63:0]             m,
    input  wire  [63:0]             s,
    input  wire  [64*ACT_W-1:0]     x,
    output wire signed [ACT_W+6:0]  t
);
    generate
        if (SINGLE_TREE) begin : g_single
            // leaves: activation, inverted where the weight is negative, zero where the plane bit is 0
            wire [64*ACT_W-1:0] v0;
            wire [63:0]         c0 = m & s;                 // one "+1" owed per negative term
            genvar i;
            for (i = 0; i < 64; i = i + 1) begin : g_leaf
                assign v0[i*ACT_W +: ACT_W] = (x[i*ACT_W +: ACT_W] ^ {ACT_W{s[i]}}) & {ACT_W{m[i]}};
            end
            // value tree: 64 x ACT_W -> 1 x (ACT_W+6)
            wire [32*(ACT_W+1)-1:0] v1;
            wire [16*(ACT_W+2)-1:0] v2;
            wire [ 8*(ACT_W+3)-1:0] v3;
            wire [ 4*(ACT_W+4)-1:0] v4;
            wire [ 2*(ACT_W+5)-1:0] v5;
            wire [   (ACT_W+6)-1:0] v6;
            lamina_addlvl #(.N(32), .W(ACT_W  )) u_v1 (.d(v0), .q(v1));
            lamina_addlvl #(.N(16), .W(ACT_W+1)) u_v2 (.d(v1), .q(v2));
            lamina_addlvl #(.N( 8), .W(ACT_W+2)) u_v3 (.d(v2), .q(v3));
            lamina_addlvl #(.N( 4), .W(ACT_W+3)) u_v4 (.d(v3), .q(v4));
            lamina_addlvl #(.N( 2), .W(ACT_W+4)) u_v5 (.d(v4), .q(v5));
            lamina_addlvl #(.N( 1), .W(ACT_W+5)) u_v6 (.d(v5), .q(v6));
            // population count of (m & s): 64 x 1 -> 1 x 7
            wire [32*2-1:0] c1;
            wire [16*3-1:0] c2;
            wire [ 8*4-1:0] c3;
            wire [ 4*5-1:0] c4;
            wire [ 2*6-1:0] c5;
            wire [     6:0] c6;
            lamina_addlvl #(.N(32), .W(1), .SIGNED_(0)) u_c1 (.d(c0), .q(c1));
            lamina_addlvl #(.N(16), .W(2), .SIGNED_(0)) u_c2 (.d(c1), .q(c2));
            lamina_addlvl #(.N( 8), .W(3), .SIGNED_(0)) u_c3 (.d(c2), .q(c3));
            lamina_addlvl #(.N( 4), .W(4), .SIGNED_(0)) u_c4 (.d(c3), .q(c4));
            lamina_addlvl #(.N( 2), .W(5), .SIGNED_(0)) u_c5 (.d(c4), .q(c5));
            lamina_addlvl #(.N( 1), .W(6), .SIGNED_(0)) u_c6 (.d(c5), .q(c6));
            wire signed [ACT_W+6:0] root = {v6[ACT_W+5], v6};
            wire signed [ACT_W+6:0] corr = {{ACT_W{1'b0}}, c6};
            assign t = root + corr;
        end else begin : g_dual
            reg signed [ACT_W+6:0] pos, neg;
            reg signed [ACT_W-1:0] xj;
            integer j;
            always @* begin
                pos = 0;
                neg = 0;
                for (j = 0; j < 64; j = j + 1) begin
                    xj = x[j*ACT_W +: ACT_W];
                    if (m[j] && !s[j]) pos = pos + xj;
                    if (m[j] &&  s[j]) neg = neg + xj;
                end
            end
            assign t = pos - neg;
        end
    endgenerate
endmodule
`default_nettype wire
