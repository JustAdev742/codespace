// Behavioural flash model for the carousel testbench (simulation only).
// TRACKS independent extents; a page request is acknowledged, then after a
// random read latency (tR) the page is delivered as PAGE_BEATS beats with
// random gaps. Counts how many times each page is read (read-disturb ground truth).
`timescale 1ns/1ps
module nand_track_model #(
    parameter TRACKS     = 4,
    parameter ROWS       = 8,
    parameter PAGE_BEATS = 32,
    parameter PAGE_AW    = 20,
    parameter NPAGES     = 64
) (
    input  wire                        clk,
    input  wire                        rst_n,
    input  wire [TRACKS-1:0]           rd_req,
    input  wire [TRACKS*PAGE_AW-1:0]   rd_page,
    output reg  [TRACKS-1:0]           rd_ack,
    output reg  [TRACKS-1:0]           rd_valid,
    output reg  [TRACKS*ROWS*64-1:0]   rd_data
);
    localparam BW = ROWS * 64;
    reg [BW-1:0] mem [0:TRACKS*NPAGES*PAGE_BEATS-1];
    integer page_reads [0:TRACKS*NPAGES-1];
    integer st [0:TRACKS-1];       // 0 idle, 1 tR wait, 2 streaming
    integer wait_n [0:TRACKS-1];
    integer beat [0:TRACKS-1];
    integer cur [0:TRACKS-1];
    integer k;
    initial for (k = 0; k < TRACKS*NPAGES; k = k + 1) page_reads[k] = 0;

    // internal bookkeeping uses blocking assignments (read only inside this block)
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            rd_ack <= {TRACKS{1'b0}}; rd_valid <= {TRACKS{1'b0}}; rd_data <= {TRACKS*BW{1'b0}};
            for (k = 0; k < TRACKS; k = k + 1) begin st[k] = 0; wait_n[k] = 0; beat[k] = 0; cur[k] = 0; end
        end else begin
            for (k = 0; k < TRACKS; k = k + 1) begin
                rd_ack[k]   <= 1'b0;
                rd_valid[k] <= 1'b0;
                if (st[k] == 0) begin
                    if (rd_req[k] && !rd_ack[k]) begin
                        rd_ack[k] <= 1'b1;
                        cur[k]    = rd_page[k*PAGE_AW +: PAGE_AW];
                        page_reads[k*NPAGES + cur[k]] = page_reads[k*NPAGES + cur[k]] + 1;
                        wait_n[k] = 4 + ($urandom % 12);
                        beat[k]   = 0;
                        st[k]     = 1;
                    end
                end else if (st[k] == 1) begin
                    if (wait_n[k] == 0) st[k] = 2; else wait_n[k] = wait_n[k] - 1;
                end else if (($urandom % 4) != 0) begin
                    rd_valid[k] <= 1'b1;
                    rd_data[k*BW +: BW] <= mem[(k*NPAGES + cur[k])*PAGE_BEATS + beat[k]];
                    if (beat[k] == PAGE_BEATS - 1) st[k] = 0;
                    beat[k] = beat[k] + 1;
                end
            end
        end
    end
endmodule
