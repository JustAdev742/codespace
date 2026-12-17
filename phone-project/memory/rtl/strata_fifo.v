// strata_fifo — small synchronous show-ahead FIFO (RAM cells on an FPGA; an SRAM macro in silicon).
`default_nettype none
module strata_fifo #(
    parameter W  = 64,
    parameter AW = 4
) (
    input  wire          clk,
    input  wire          rst_n,
    input  wire          clear,
    input  wire          push,
    input  wire [W-1:0]  din,
    input  wire          pop,
    output wire [W-1:0]  dout,
    output wire          empty,
    output reg  [AW:0]   count
);
    reg [W-1:0]  mem [0:(1<<AW)-1];
    reg [AW-1:0] rp, wp;
    assign dout  = mem[rp];
    assign empty = (count == 0);
    // Storage has no reset: an entry is never read before it is written. Keeping the write out
    // of the reset block is what lets synthesis use RAM cells instead of flip-flops.
    always @(posedge clk) begin
        if (push && !clear) mem[wp] <= din;
    end
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            rp <= {AW{1'b0}}; wp <= {AW{1'b0}}; count <= {(AW+1){1'b0}};
        end else if (clear) begin
            rp <= {AW{1'b0}}; wp <= {AW{1'b0}}; count <= {(AW+1){1'b0}};
        end else begin
            if (push) wp <= wp + 1'b1;
            if (pop)  rp <= rp + 1'b1;
            count <= count + {{AW{1'b0}}, push} - {{AW{1'b0}}, pop};
        end
    end
endmodule
`default_nettype wire
