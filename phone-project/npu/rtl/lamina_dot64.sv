// lamina_dot64 — one bit-plane partial dot product over 64 columns.
//
// Computes  t = sum_j  m[j] * (s[j] ? -x[j] : x[j])
// where m is one magnitude bit-plane of 64 weights, s their sign bits and x the
// 64 signed activations. There is no multiplier: a weight bit only gates an
// activation into the adder tree. This is the whole arithmetic core of the NPU's
// GEMV path; precision is set by how many planes are streamed through it.
//
// Purely combinational. Range: |t| <= 64 * 2^(ACT_W-1), so ACT_W+7 bits signed.
`default_nettype none
module lamina_dot64 #(
    parameter ACT_W = 8
) (
    input  wire  [63:0]             m,
    input  wire  [63:0]             s,
    input  wire  [64*ACT_W-1:0]     x,
    output reg signed [ACT_W+6:0]   t
);
    // Two gated trees (positive and negative terms) keep the logic to AND gates
    // and adders; the subtraction happens once at the root.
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
        t = pos - neg;
    end
endmodule
`default_nettype wire
