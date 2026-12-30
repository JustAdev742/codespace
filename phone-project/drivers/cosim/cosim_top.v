// Top level for the RTL server: the weight-path peripheral with the same parameters the
// prototype SoC uses (soc_params.vh is written by soc/run_proto.py's generate()).
`include "soc_params.vh"
`default_nettype none
module cosim_top (
    input  wire        clk,
    input  wire        rst_n,
    input  wire        req,
    input  wire        we,
    input  wire [17:0] addr,
    input  wire [31:0] wdata,
    output wire        ready,
    output wire [31:0] rdata,
    output wire        irq,
    output wire        running
);
    strata_periph #(.FLASH_IMAGE("flash.hex"), .ROWS(`SOC_ROWS), .LANES(`SOC_LANES), .CHUNKS(`SOC_CHUNKS),
                    .CHUNK_AW(`SOC_CHUNK_AW), .LANE_AW(`SOC_LANE_AW), .TRACKS(`SOC_TRACKS),
                    .PAGE_BEATS(`SOC_PAGE_BEATS), .NPAGES(`SOC_NPAGES), .TERNARY(`SOC_TERNARY)) u_periph (
        .clk(clk), .rst_n(rst_n), .req(req), .we(we), .addr(addr), .wdata(wdata),
        .ready(ready), .rdata(rdata), .irq(irq), .running(running));
endmodule
`default_nettype wire
