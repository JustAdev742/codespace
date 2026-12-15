// strata_trit_unpack — base-3 ternary weight stream to Lamina bit-planes (Tier W, rev B).
//
// Purpose
//   Ternary weights {-1, 0, +1} are stored in the flash weight tier five per byte
//   (base 3, 1.6 bits per weight) instead of as two bit-planes (2 bits per weight).
//   The flash is the bottleneck of the weight path, so 20% fewer bits per weight is
//   25% more weights per second from the same dies. This block sits between the
//   carousel and lamina_gemv and turns the packed bytes back into what Lamina eats:
//   for every 64-column chunk, a sign plane (OP_SIGN) and a non-zero plane
//   (OP_MAG_LAST), one bit per row and column, and an OP_COMMIT after each row block.
//
// Code and layout (memory/ternary/trit_pack.py is the reference model)
//   byte = d0 + 3*d1 + 9*d2 + 27*d3 + 81*d4, digit d = trit + 1, least significant first.
//   Trit order: for each chunk, for each row r, the 64 trits of that row; no padding
//   between chunks or row blocks. 64 trits make a "slot" (one row of one chunk), so a
//   chunk is ROWS slots and an input beat of IN_BYTES bytes is 5*IN_BYTES/64 slots.
//   Bytes 243..255 are not code words: they are counted in stat_bad_bytes (a flash
//   error that escaped ECC shows up here instead of silently becoming weights).
//
// Digit extraction uses q = (v*171) >> 9, which equals v/3 for every 8-bit v (checked
// exhaustively by trit_pack.check_div3 and by the all_codes test case): no divider. The
// constant multiplies are written as shifts and adds, which is what they become in gates
// anyway; written as `*`, FPGA synthesis maps each of the 512 onto a multiplier block, and an
// ECP5-85F has 156.
// Written in the same conservative subset as lamina_gemv (Verilator, Icarus, Yosys).
`default_nettype none
module strata_trit_unpack #(
    parameter ROWS     = 8,             // Lamina rows: a chunk is ROWS slots
    parameter IN_BYTES = 64,            // packed bytes per input beat; a multiple of 64
    parameter BLK_W    = 24
) (
    input  wire                     clk,
    input  wire                     rst_n,

    input  wire [15:0]              cfg_chunks,     // 64-column chunks per row block
    input  wire [BLK_W-1:0]         cfg_blocks,     // row blocks in the stream
    input  wire                     start,
    output reg                      busy,
    output reg                      done,

    // packed bytes from the carousel
    input  wire                     in_valid,
    output wire                     in_ready,
    input  wire [IN_BYTES*8-1:0]    in_data,

    // Lamina weight stream
    output reg                      s_valid,
    input  wire                     s_ready,
    output reg  [1:0]               s_op,
    output reg  [ROWS*64-1:0]       s_data,

    output reg  [31:0]              stat_bad_bytes
);
    localparam [1:0] OP_SIGN = 2'd0, OP_MAG_LAST = 2'd2, OP_COMMIT = 2'd3;
    localparam IN_SLOTS = 5 * IN_BYTES / 64;
    localparam CH_SLOTS = ROWS;
    localparam CAP      = 2 * CH_SLOTS + IN_SLOTS - 1;   // keeps the output busy every cycle
    localparam F_W      = 6;                              // fill counter width, CAP < 64
    localparam [F_W-1:0] CAP_F = CAP, IN_F = IN_SLOTS, CH_F = CH_SLOTS;

    // ------------------------------------------------------------ decode one beat
    function [15:0] mul171;                  // v * 171 = v * (128 + 32 + 8 + 2 + 1)
        input [7:0] v;
        begin
            mul171 = ({8'd0, v} << 7) + ({8'd0, v} << 5) + ({8'd0, v} << 3) + ({8'd0, v} << 1) + {8'd0, v};
        end
    endfunction
    function [7:0] mul3;                     // q * 3, modulo 256
        input [7:0] q;
        begin
            mul3 = {q[6:0], 1'b0} + q;
        end
    endfunction

    wire [IN_SLOTS*64-1:0] dec_sgn, dec_nz;
    wire [IN_BYTES-1:0]    dec_bad;
    genvar b, j;
    generate
        for (b = 0; b < IN_BYTES; b = b + 1) begin : g_byte
            wire [7:0]  v0 = in_data[b*8 +: 8];
            wire [15:0] m0 = mul171(v0);
            wire [7:0]  q0 = m0[15:9];
            wire [15:0] m1 = mul171(q0);
            wire [7:0]  q1 = m1[15:9];
            wire [15:0] m2 = mul171(q1);
            wire [7:0]  q2 = m2[15:9];
            wire [15:0] m3 = mul171(q2);
            wire [7:0]  q3 = m3[15:9];
            wire [9:0]  d;                    // five 2-bit digits
            assign d[1:0] = v0 - mul3(q0);
            assign d[3:2] = q0 - mul3(q1);
            assign d[5:4] = q1 - mul3(q2);
            assign d[7:6] = q2 - mul3(q3);
            assign d[9:8] = q3[1:0];
            assign dec_bad[b] = (v0 > 8'd242);
            for (j = 0; j < 5; j = j + 1) begin : g_digit
                assign dec_sgn[5*b + j] = (d[2*j +: 2] == 2'd0);   // trit -1
                assign dec_nz[5*b + j]  = (d[2*j +: 2] != 2'd1);   // trit != 0
            end
        end
    endgenerate

    function [7:0] popcount;
        input [IN_BYTES-1:0] x;
        integer k;
        begin
            popcount = 8'd0;
            for (k = 0; k < IN_BYTES; k = k + 1) popcount = popcount + {7'd0, x[k]};
        end
    endfunction

    // ------------------------------------------------------------ slot buffer
    reg  [63:0]     sgn [0:CAP-1];
    reg  [63:0]     nzm [0:CAP-1];
    reg  [F_W-1:0]  fill;
    reg  [31:0]     rem_in;          // slots still to accept
    reg  [15:0]     chunk_cnt;
    reg  [BLK_W-1:0] blk_cnt;
    reg  [1:0]      phase;           // 0: sign beat next, 1: magnitude beat next, 2: commit next

    wire out_free = !s_valid || s_ready;                 // output register can be loaded
    wire emit     = busy && out_free && ((phase == 2'd2) || (fill >= CH_F));
    wire shift    = emit && (phase == 2'd1);             // the chunk leaves the buffer
    assign in_ready = busy && (rem_in != 32'd0) && (fill + IN_F <= CAP_F);
    wire take_in  = in_valid && in_ready;
    wire [F_W-1:0] base = shift ? (fill - CH_F) : fill;  // where the new slots go

    wire [ROWS*64-1:0] head_sgn, head_nz;
    generate
        for (j = 0; j < ROWS; j = j + 1) begin : g_head
            assign head_sgn[j*64 +: 64] = sgn[j];
            assign head_nz[j*64 +: 64]  = nzm[j];
        end
    endgenerate

    integer s;
    always @(posedge clk) begin
        for (s = 0; s < CAP; s = s + 1) begin
            if (take_in && s >= base && s < base + IN_SLOTS) begin
                sgn[s] <= dec_sgn[(s - base)*64 +: 64];
                nzm[s] <= dec_nz[(s - base)*64 +: 64];
            end else if (shift) begin
                if (s + CH_SLOTS < CAP) begin
                    sgn[s] <= sgn[s + CH_SLOTS];
                    nzm[s] <= nzm[s + CH_SLOTS];
                end
            end
        end
    end

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            busy <= 1'b0; done <= 1'b0; fill <= {F_W{1'b0}}; rem_in <= 32'd0;
            chunk_cnt <= 16'd0; blk_cnt <= {BLK_W{1'b0}}; phase <= 2'd0;
            s_valid <= 1'b0; s_op <= OP_SIGN; s_data <= {ROWS*64{1'b0}};
            stat_bad_bytes <= 32'd0;
        end else begin
            if (s_valid && s_ready) s_valid <= 1'b0;
            if (start && !busy) begin
                busy      <= 1'b1;
                done      <= 1'b0;
                fill      <= {F_W{1'b0}};
                rem_in    <= cfg_blocks * cfg_chunks * ROWS;
                chunk_cnt <= 16'd0;
                blk_cnt   <= {BLK_W{1'b0}};
                phase     <= 2'd0;
            end else if (busy) begin
                fill <= base + (take_in ? IN_F : {F_W{1'b0}});
                if (take_in) begin
                    rem_in <= (rem_in > IN_SLOTS) ? rem_in - IN_SLOTS : 32'd0;
                    stat_bad_bytes <= stat_bad_bytes + popcount(dec_bad);
                end
                if (emit) begin
                    s_valid <= 1'b1;
                    case (phase)
                        2'd0: begin s_op <= OP_SIGN;     s_data <= head_sgn; phase <= 2'd1; end
                        2'd1: begin
                            s_op <= OP_MAG_LAST; s_data <= head_nz;
                            if (chunk_cnt + 16'd1 == cfg_chunks) begin chunk_cnt <= 16'd0; phase <= 2'd2; end
                            else begin chunk_cnt <= chunk_cnt + 16'd1; phase <= 2'd0; end
                        end
                        default: begin
                            s_op <= OP_COMMIT; s_data <= {ROWS*64{1'b0}}; phase <= 2'd0;
                            if (blk_cnt + 1'b1 == cfg_blocks) begin busy <= 1'b0; done <= 1'b1; end
                            blk_cnt <= blk_cnt + 1'b1;
                        end
                    endcase
                end
            end
        end
    end
endmodule
`default_nettype wire
