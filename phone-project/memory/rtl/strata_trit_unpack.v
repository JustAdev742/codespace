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
// Structure (rev B.1: the 8-row build fits an ECP5-85F)
//   decode    a 256-entry table per byte gives its five sign and non-zero bits, read
//             one clock after the byte is accepted: on an FPGA the tables are block
//             RAMs (two bytes per DP16KD), in an ASIC a registered ROM. The table is
//             built at elaboration by the digit extraction below, q = (v*171) >> 9,
//             which equals v/3 for every 8-bit v (trit_pack.check_div3 and the
//             all_codes test case).
//   slot banks NBK banks of DEPTH slots each; slot k of the stream goes to bank k mod NBK,
//             so the IN_SLOTS slots of one beat land in different banks (one write port
//             each) and the ROWS slots of one chunk are read from ROWS banks at one entry
//             (one read port each). NBK is the smallest ROWS * 2^m that is at least
//             IN_SLOTS. On an FPGA the banks are distributed RAM.
//   The first version kept a 20-slot shift register written at any position and decoded
//   with shift-and-add logic: 20,600 of the 8-row prototype's 76,500 LUTs.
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
    // banks: the smallest ROWS * 2^m that is at least IN_SLOTS (a power of two: ROWS is one)
    localparam NBK      = (ROWS >= IN_SLOTS) ? ROWS : (2 * ROWS >= IN_SLOTS) ? 2 * ROWS :
                          (4 * ROWS >= IN_SLOTS) ? 4 * ROWS : (8 * ROWS >= IN_SLOTS) ? 8 * ROWS : 16 * ROWS;
    localparam BK_AW    = (NBK > 1) ? $clog2(NBK) : 1;
    localparam GROUPS   = NBK / ROWS;   // chunks side by side in one bank row
    localparam DEPTH_AW = 2;
    localparam DEPTH    = 1 << DEPTH_AW;
    localparam CAP      = NBK * DEPTH;  // slots held; at least 2*ROWS + 2*IN_SLOTS, so the output never waits
    localparam K_AW     = $clog2(CAP);  // slot index modulo CAP
    localparam F_W      = K_AW + 2;     // fill counter width
    localparam [F_W-1:0] CAP_F = CAP, IN_F = IN_SLOTS, CH_F = CH_SLOTS;

    // ------------------------------------------------------------ decode table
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
    function [9:0] code;                     // {non-zero bits d4..d0, sign bits d4..d0} of one byte
        input [7:0] v0;
        reg [15:0] m0, m1, m2, m3;
        reg [7:0]  q0, q1, q2, q3;
        reg [9:0]  d;                        // five 2-bit digits
        integer j;
        begin
            m0 = mul171(v0); q0 = m0[15:9];
            m1 = mul171(q0); q1 = m1[15:9];
            m2 = mul171(q1); q2 = m2[15:9];
            m3 = mul171(q2); q3 = m3[15:9];
            d[1:0] = v0 - mul3(q0);
            d[3:2] = q0 - mul3(q1);
            d[5:4] = q1 - mul3(q2);
            d[7:6] = q2 - mul3(q3);
            d[9:8] = q3[1:0];
            for (j = 0; j < 5; j = j + 1) begin
                code[j]     = (d[2*j +: 2] == 2'd0);   // trit -1
                code[5 + j] = (d[2*j +: 2] != 2'd1);   // trit != 0
            end
        end
    endfunction

    function [2559:0] code_table;            // code() of every byte value, built once at elaboration
        input unused;
        integer v;
        begin
            for (v = 0; v < 256; v = v + 1) code_table[v*10 +: 10] = code(v[7:0]);
        end
    endfunction
    localparam [2559:0] CODE = code_table(1'b0);

    // two bytes per table, one read port each: an ECP5 DP16KD in true dual-port mode
    wire [IN_SLOTS*64-1:0] dec_sgn, dec_nz;
    wire                   take_in;
    genvar b, j;
    generate
        for (b = 0; b < IN_BYTES; b = b + 2) begin : g_pair
            reg [9:0] rom [0:255];
            reg [9:0] qa, qb;
            integer v;
            initial for (v = 0; v < 256; v = v + 1) rom[v] = CODE[v*10 +: 10];
            always @(posedge clk) if (take_in) begin
                qa <= rom[in_data[b*8 +: 8]];
                qb <= rom[in_data[(b+1)*8 +: 8]];
            end
            for (j = 0; j < 5; j = j + 1) begin : g_digit
                assign dec_sgn[5*b + j]     = qa[j];
                assign dec_nz[5*b + j]      = qa[5 + j];
                assign dec_sgn[5*b + 5 + j] = qb[j];
                assign dec_nz[5*b + 5 + j]  = qb[5 + j];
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
    function [IN_BYTES-1:0] bad_bytes;       // not a code word: 243..255
        input [IN_BYTES*8-1:0] x;
        integer k;
        begin
            for (k = 0; k < IN_BYTES; k = k + 1) bad_bytes[k] = (x[k*8 +: 8] > 8'd242);
        end
    endfunction

    // ------------------------------------------------------------ slot banks
    reg  [F_W-1:0]   fill;           // slots written and not yet sent
    reg  [31:0]      rem_in;         // slots still to accept
    reg  [15:0]      chunk_cnt;
    reg  [BLK_W-1:0] blk_cnt;
    reg  [1:0]       phase;          // 0: sign beat next, 1: magnitude beat next, 2: commit next
    reg              wr_v;           // the beat accepted last clock is decoded: write it now
    reg  [K_AW-1:0]  wk;             // slot index of that beat's first slot, modulo CAP
    reg  [K_AW-1:0]  rk;             // slot index of the next chunk's first slot, modulo CAP

    wire out_free = !s_valid || s_ready;                 // output register can be loaded
    wire emit     = busy && out_free && ((phase == 2'd2) || (fill >= CH_F));
    wire shift    = emit && (phase == 2'd1);             // the chunk leaves the banks
    wire [F_W-1:0] pending = fill + (wr_v ? IN_F : {F_W{1'b0}});
    assign in_ready = busy && (rem_in != 32'd0) && (pending + IN_F <= CAP_F);
    assign take_in  = in_valid && in_ready;

    wire [BK_AW-1:0]   wbank = wk % NBK;
    wire [DEPTH_AW-1:0] wrow = wk / NBK;
    wire [BK_AW-1:0]   rbank = (GROUPS == 1) ? {BK_AW{1'b0}} : rk % NBK;   // a multiple of ROWS
    wire [DEPTH_AW-1:0] rrow = rk / NBK;
    wire [NBK*128-1:0] bank_q;
    generate
        for (b = 0; b < NBK; b = b + 1) begin : g_bank
            reg  [127:0] mem [0:DEPTH-1];
            wire [BK_AW-1:0] p = (b - wbank) % NBK;      // which slot of the beat lands here
            wire we = wr_v && (p < IN_SLOTS);
            wire [DEPTH_AW-1:0] wa = wrow + ((b < wbank) ? 1'b1 : 1'b0);
            always @(posedge clk)
                if (we) mem[wa] <= {dec_nz[p*64 +: 64], dec_sgn[p*64 +: 64]};
            assign bank_q[b*128 +: 128] = mem[rrow];
        end
    endgenerate

    wire [ROWS*64-1:0] head_sgn, head_nz;
    generate
        for (j = 0; j < ROWS; j = j + 1) begin : g_head
            wire [127:0] q = bank_q[(rbank + j)*128 +: 128];
            assign head_sgn[j*64 +: 64] = q[63:0];
            assign head_nz[j*64 +: 64]  = q[127:64];
        end
    endgenerate

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            busy <= 1'b0; done <= 1'b0; fill <= {F_W{1'b0}}; rem_in <= 32'd0;
            chunk_cnt <= 16'd0; blk_cnt <= {BLK_W{1'b0}}; phase <= 2'd0;
            wr_v <= 1'b0; wk <= {K_AW{1'b0}}; rk <= {K_AW{1'b0}};
            s_valid <= 1'b0; s_op <= OP_SIGN; s_data <= {ROWS*64{1'b0}};
            stat_bad_bytes <= 32'd0;
        end else begin
            wr_v <= take_in;
            if (s_valid && s_ready) s_valid <= 1'b0;
            if (start && !busy) begin
                busy      <= 1'b1;
                done      <= 1'b0;
                fill      <= {F_W{1'b0}};
                rem_in    <= cfg_blocks * cfg_chunks * ROWS;
                chunk_cnt <= 16'd0;
                blk_cnt   <= {BLK_W{1'b0}};
                phase     <= 2'd0;
                wk        <= {K_AW{1'b0}};
                rk        <= {K_AW{1'b0}};
            end else if (busy) begin
                fill <= fill - (shift ? CH_F : {F_W{1'b0}}) + (wr_v ? IN_F : {F_W{1'b0}});
                if (wr_v) wk <= wk + IN_SLOTS;
                if (shift) rk <= rk + CH_SLOTS;
                if (take_in) begin
                    rem_in <= (rem_in > IN_SLOTS) ? rem_in - IN_SLOTS : 32'd0;
                    stat_bad_bytes <= stat_bad_bytes + popcount(bad_bytes(in_data));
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
