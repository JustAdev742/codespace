// axi_ram256 — behavioural AXI4 memory for the XiangShan memory port (256-bit data).
// One read and one write transaction at a time; INCR bursts; byte strobes honoured.
// Simulation model only.
`default_nettype none
module axi_ram256 #(
    parameter        IDW        = 14,
    parameter        AW         = 48,
    parameter        WORDS_LOG2 = 19,                 // 2^19 x 32 bytes = 16 MiB
    parameter [47:0] BASE       = 48'h0000_8000_0000,
    parameter        IMAGE      = "program.hex"       // one 256-bit word per line
) (
    input  wire            clk,
    input  wire            rst,
    output wire            awready,
    input  wire            awvalid,
    input  wire [IDW-1:0]  awid,
    input  wire [AW-1:0]   awaddr,
    input  wire [2:0]      awsize,
    output wire            wready,
    input  wire            wvalid,
    input  wire [255:0]    wdata,
    input  wire [31:0]     wstrb,
    input  wire            wlast,
    input  wire            bready,
    output wire            bvalid,
    output wire [IDW-1:0]  bid,
    output wire            arready,
    input  wire            arvalid,
    input  wire [IDW-1:0]  arid,
    input  wire [AW-1:0]   araddr,
    input  wire [7:0]      arlen,
    input  wire [2:0]      arsize,
    input  wire            rready,
    output wire            rvalid,
    output wire [IDW-1:0]  rid,
    output wire [255:0]    rdata,
    output wire            rlast
);
    reg [255:0] mem [0:(1<<WORDS_LOG2)-1];
    initial $readmemh(IMAGE, mem);

    function automatic [AW-1:0] next_addr(input [AW-1:0] a, input [2:0] size);
        next_addr = ((a >> size) << size) + ({{(AW-1){1'b0}}, 1'b1} << size);
    endfunction

    // ---- read
    reg            r_busy;
    reg [IDW-1:0]  r_id;
    reg [AW-1:0]   r_addr;
    reg [7:0]      r_left;
    reg [2:0]      r_size;
    wire [AW-1:0]  r_off = r_addr - BASE;
    assign arready = !r_busy;
    assign rvalid  = r_busy;
    assign rid     = r_id;
    assign rlast   = r_busy && (r_left == 8'd0);
    assign rdata   = mem[r_off[5 +: WORDS_LOG2]];
    always @(posedge clk) begin
        if (rst) r_busy <= 1'b0;
        else if (arvalid && arready) begin
            r_busy <= 1'b1; r_id <= arid; r_addr <= araddr; r_left <= arlen; r_size <= arsize;
        end else if (rvalid && rready) begin
            if (r_left == 8'd0) r_busy <= 1'b0;
            else begin r_left <= r_left - 8'd1; r_addr <= next_addr(r_addr, r_size); end
        end
    end

    // ---- write
    reg [1:0]      w_st;                   // 0 idle, 1 data, 2 response
    reg [IDW-1:0]  w_id;
    reg [AW-1:0]   w_addr;
    reg [2:0]      w_size;
    wire [AW-1:0]  w_off = w_addr - BASE;
    assign awready = (w_st == 2'd0);
    assign wready  = (w_st == 2'd1);
    assign bvalid  = (w_st == 2'd2);
    assign bid     = w_id;
    integer b;
    always @(posedge clk) begin
        if (rst) w_st <= 2'd0;
        else case (w_st)
            2'd0: if (awvalid) begin w_st <= 2'd1; w_id <= awid; w_addr <= awaddr; w_size <= awsize; end
            2'd1: if (wvalid) begin
                for (b = 0; b < 32; b = b + 1)
                    if (wstrb[b]) mem[w_off[5 +: WORDS_LOG2]][b*8 +: 8] <= wdata[b*8 +: 8];
                w_addr <= next_addr(w_addr, w_size);
                if (wlast) w_st <= 2'd2;
            end
            default: if (bready) w_st <= 2'd0;
        endcase
    end
endmodule
`default_nettype wire
