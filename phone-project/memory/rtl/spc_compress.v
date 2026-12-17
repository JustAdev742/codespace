// spc_compress — Strata Page Compressor, compression side.
//
// Purpose: transparent compression of cold 4 KB pages inside the memory tier
// controller (Tier C of the Strata memory architecture), so that the OS sees more
// usable DRAM than is physically fitted. One 32-bit word per clock, 16-entry
// direct-mapped dictionary, no history window: cheap enough to sit in the memory
// path. WKdm-class algorithm; bit-exact with memory/model/spc.py.
//
// Per input word w, idx = fold4(w >> 10):
//   00 ZERO     w == 0                        2 bits
//   01 EXACT    dict[idx] == w                2 + 4 bits
//   10 PARTIAL  dict[idx][31:10] == w[31:10]  2 + 4 + 10 bits   dict[idx] <= w
//   11 MISS     otherwise                     2 + 32 bits       dict[idx] <= w
// Fields are packed LSB-first into 32-bit output words.
//
// Handshake: `start` clears state. Words are accepted when in_valid && in_ready.
// in_last marks the final word of the page. Output words appear on out_valid
// (the sink must always accept); out_last marks the final one and `done` pulses
// with total_bits valid. in_ready drops for a cycle when two output words are
// owed (only after long runs of MISS words).
`default_nettype none
module spc_compress (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        start,

    input  wire        in_valid,
    output wire        in_ready,
    input  wire [31:0] in_data,
    input  wire        in_last,

    output reg         out_valid,
    output reg  [31:0] out_data,
    output reg         out_last,

    output reg         done,
    output reg  [15:0] total_bits,
    output reg  [10:0] cnt_zero, cnt_exact, cnt_partial, cnt_miss
);
    function [3:0] fold4;
        input [21:0] h;
        begin
            fold4 = h[3:0] ^ h[7:4] ^ h[11:8] ^ h[15:12] ^ h[19:16] ^ {2'b00, h[21:20]};
        end
    endfunction

    reg [31:0] dict [0:15];
    reg [65:0] acc;
    reg [6:0]  nbits;
    reg        flushing;     // in_last has been accepted
    reg        busy;

    wire [21:0] hi   = in_data[31:10];
    wire [3:0]  idx  = fold4(hi);
    wire [31:0] dval = dict[idx];
    wire        is_zero    = (in_data == 32'd0);
    wire        is_exact   = !is_zero && (dval == in_data);
    wire        is_partial = !is_zero && !is_exact && (dval[31:10] == hi);
    wire        is_miss    = !is_zero && !is_exact && !is_partial;

    wire [33:0] field = is_zero    ? 34'd0 :
                        is_exact   ? {28'd0, idx, 2'b01} :
                        is_partial ? {18'd0, in_data[9:0], idx, 2'b10} :
                                     {in_data, 2'b11};
    wire [5:0]  flen  = is_zero ? 6'd2 : is_exact ? 6'd6 : is_partial ? 6'd16 : 6'd34;

    // one output word leaves per cycle whenever at least 32 bits are buffered
    wire        emit      = busy && (nbits >= 7'd32);
    wire [6:0]  nb_after  = emit ? (nbits - 7'd32) : nbits;
    wire [65:0] acc_after = emit ? (acc >> 32) : acc;
    assign in_ready = busy && !flushing && (nb_after < 7'd32);
    wire        take = in_valid && in_ready;

    // once the whole page is in: drain full words, then one final partial word
    wire        tail      = busy && flushing && !emit && (nbits != 7'd0);
    wire        last_full = emit && flushing && (nbits == 7'd32);

    integer i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            acc <= 66'd0; nbits <= 7'd0; flushing <= 1'b0; busy <= 1'b0;
            out_valid <= 1'b0; out_data <= 32'd0; out_last <= 1'b0; done <= 1'b0;
            total_bits <= 16'd0;
            cnt_zero <= 11'd0; cnt_exact <= 11'd0; cnt_partial <= 11'd0; cnt_miss <= 11'd0;
            for (i = 0; i < 16; i = i + 1) dict[i] <= 32'd0;
        end else begin
            out_valid <= 1'b0;
            out_last  <= 1'b0;
            done      <= 1'b0;
            if (start) begin
                acc <= 66'd0; nbits <= 7'd0; flushing <= 1'b0; busy <= 1'b1;
                total_bits <= 16'd0;
                cnt_zero <= 11'd0; cnt_exact <= 11'd0; cnt_partial <= 11'd0; cnt_miss <= 11'd0;
                for (i = 0; i < 16; i = i + 1) dict[i] <= 32'd0;
            end else if (busy) begin
                // ---- output side
                if (emit || tail) begin
                    out_valid <= 1'b1;
                    out_data  <= acc[31:0];
                end
                if (last_full || tail) begin
                    out_last <= 1'b1;
                    done     <= 1'b1;
                    busy     <= 1'b0;
                end
                // ---- bit accumulator
                if (take) begin
                    acc        <= acc_after | ({32'd0, field} << nb_after);
                    nbits      <= nb_after + {1'b0, flen};
                    total_bits <= total_bits + {10'd0, flen};
                    if (is_partial || is_miss) dict[idx] <= in_data;
                    if (is_zero)    cnt_zero    <= cnt_zero + 11'd1;
                    if (is_exact)   cnt_exact   <= cnt_exact + 11'd1;
                    if (is_partial) cnt_partial <= cnt_partial + 11'd1;
                    if (is_miss)    cnt_miss    <= cnt_miss + 11'd1;
                    if (in_last)    flushing    <= 1'b1;
                end else if (tail) begin
                    acc   <= 66'd0;
                    nbits <= 7'd0;
                end else begin
                    acc   <= acc_after;
                    nbits <= nb_after;
                end
            end
        end
    end
endmodule
`default_nettype wire
