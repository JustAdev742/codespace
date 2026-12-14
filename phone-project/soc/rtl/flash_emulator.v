// flash_emulator — synthesisable stand-in for the NAND tracks in the prototype SoC.
// One block RAM holds TRACKS extents; a page request is acknowledged, held for a
// fixed read latency (TR_CYCLES, standing in for tR), then delivered as
// PAGE_BEATS consecutive beats. Counts page reads per track.
// The randomised behavioural model used for unit verification is memory/tb/nand_track_model.v.
`default_nettype none
module flash_emulator #(
    parameter TRACKS     = 4,
    parameter ROWS       = 8,
    parameter PAGE_BEATS = 8,
    parameter PAGE_AW    = 20,
    parameter NPAGES     = 16,
    parameter TR_CYCLES  = 12,
    parameter IMAGE      = "flash.hex"
) (
    input  wire                        clk,
    input  wire                        rst_n,
    input  wire [TRACKS-1:0]           rd_req,
    input  wire [TRACKS*PAGE_AW-1:0]   rd_page,
    output reg  [TRACKS-1:0]           rd_ack,
    output reg  [TRACKS-1:0]           rd_valid,
    output wire [TRACKS*ROWS*64-1:0]   rd_data
);
    localparam BW    = ROWS * 64;
    localparam DEPTH = TRACKS * NPAGES * PAGE_BEATS;
    (* ram_style = "block" *) reg [BW-1:0] mem [0:DEPTH-1];
    initial $readmemh(IMAGE, mem);

    // one read port, served round-robin: the prototype streams one track at a time fast enough
    reg [1:0]   st;                 // 0 idle, 1 latency, 2 streaming
    reg [7:0]   trk;
    reg [15:0]  wait_n, beat;
    reg [31:0]  base;
    reg [BW-1:0] q;
    reg [7:0]   trk_q;
    reg         q_valid;
    integer k;
    reg found;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            st <= 2'd0; trk <= 8'd0; wait_n <= 16'd0; beat <= 16'd0; base <= 32'd0;
            rd_ack <= {TRACKS{1'b0}}; q_valid <= 1'b0; trk_q <= 8'd0; rd_valid <= {TRACKS{1'b0}};
        end else begin
            rd_ack  <= {TRACKS{1'b0}};
            q_valid <= 1'b0;
            rd_valid <= {TRACKS{1'b0}};
            if (q_valid) rd_valid[trk_q] <= 1'b1;
            case (st)
                2'd0: begin
                    found = 1'b0;
                    for (k = 0; k < TRACKS; k = k + 1)
                        if (!found && rd_req[k] && !rd_ack[k]) begin
                            found  = 1'b1;
                            rd_ack[k] <= 1'b1;
                            trk    <= k[7:0];
                            base   <= (k * NPAGES + rd_page[k*PAGE_AW +: PAGE_AW]) * PAGE_BEATS;
                            wait_n <= TR_CYCLES;
                            beat   <= 16'd0;
                            st     <= 2'd1;
                        end
                end
                2'd1: if (wait_n == 16'd0) st <= 2'd2; else wait_n <= wait_n - 16'd1;
                default: begin
                    q       <= mem[base + beat];
                    q_valid <= 1'b1;
                    trk_q   <= trk;
                    beat    <= beat + 16'd1;
                    if (beat == PAGE_BEATS - 1) st <= 2'd0;
                end
            endcase
        end
    end
    // registered data is presented to every track; rd_valid selects the owner
    reg [BW-1:0] q2;
    always @(posedge clk) q2 <= q;
    genvar t;
    generate for (t = 0; t < TRACKS; t = t + 1) begin : g_out
        assign rd_data[t*BW +: BW] = q2;
    end endgenerate
endmodule
`default_nettype wire
