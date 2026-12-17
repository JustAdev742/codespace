// spc_decompress — Strata Page Compressor, decompression side.
//
// Inverse of spc_compress; bit-exact with memory/model/spc.py. Produces
// PAGE_WORDS 32-bit words from a compressed stream. `in_last` marks the final
// compressed word (the tier controller knows each page's compressed length).
// Up to one word is produced per clock; the sink must always accept.
`default_nettype none
module spc_decompress #(
    parameter PAGE_WORDS = 1024
) (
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
    output reg         done
);
    function [3:0] fold4;
        input [21:0] h;
        begin
            fold4 = h[3:0] ^ h[7:4] ^ h[11:8] ^ h[15:12] ^ h[19:16] ^ {2'b00, h[21:20]};
        end
    endfunction

    reg [31:0] dict [0:15];
    reg [95:0] acc;
    reg [6:0]  have;
    reg        src_done;
    reg        busy;
    reg [10:0] count;

    wire [1:0]  tag   = acc[1:0];
    wire [3:0]  fidx  = acc[5:2];
    wire [31:0] dval  = dict[fidx];
    wire [31:0] w_dec = (tag == 2'b00) ? 32'd0 :
                        (tag == 2'b01) ? dval :
                        (tag == 2'b10) ? {dval[31:10], acc[15:6]} :
                                         acc[33:2];
    wire [5:0]  flen  = (tag == 2'b00) ? 6'd2 : (tag == 2'b01) ? 6'd6 : (tag == 2'b10) ? 6'd16 : 6'd34;

    wire        can_decode = busy && (count < PAGE_WORDS) && ((have >= 7'd34) || src_done);
    wire [6:0]  have2 = can_decode ? (have - {1'b0, flen}) : have;
    wire [95:0] acc2  = can_decode ? (acc >> flen) : acc;
    assign in_ready = busy && !src_done && (have2 <= 7'd64);
    wire        load = in_valid && in_ready;

    integer i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            acc <= 96'd0; have <= 7'd0; src_done <= 1'b0; busy <= 1'b0; count <= 11'd0;
            out_valid <= 1'b0; out_data <= 32'd0; out_last <= 1'b0; done <= 1'b0;
            for (i = 0; i < 16; i = i + 1) dict[i] <= 32'd0;
        end else begin
            out_valid <= 1'b0;
            out_last  <= 1'b0;
            done      <= 1'b0;
            if (start) begin
                acc <= 96'd0; have <= 7'd0; src_done <= 1'b0; busy <= 1'b1; count <= 11'd0;
                for (i = 0; i < 16; i = i + 1) dict[i] <= 32'd0;
            end else if (busy) begin
                if (can_decode) begin
                    out_valid <= 1'b1;
                    out_data  <= w_dec;
                    out_last  <= (count == PAGE_WORDS - 1);
                    count     <= count + 11'd1;
                    if (tag == 2'b10) dict[fidx] <= w_dec;
                    if (tag == 2'b11) dict[fold4(w_dec[31:10])] <= w_dec;
                    if (count == PAGE_WORDS - 1) begin
                        done <= 1'b1;
                        busy <= 1'b0;
                    end
                end
                if (load) begin
                    acc  <= acc2 | ({64'd0, in_data} << have2);
                    have <= have2 + 7'd32;
                    if (in_last) src_done <= 1'b1;
                end else begin
                    acc  <= acc2;
                    have <= have2;
                end
            end
        end
    end
endmodule
`default_nettype wire
