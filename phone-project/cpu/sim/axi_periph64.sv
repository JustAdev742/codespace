// axi_periph64 — behavioural AXI4 slave for the XiangShan peripheral port (64-bit data).
// Decodes a console/exit block itself and forwards one address window to a simple
// request/ready register bus (the Strata peripheral). 32-bit registers; single-beat
// accesses are what the core's MMIO path issues, bursts are answered beat by beat.
// Simulation model only.
//
//   CONSOLE_BASE + 0x0  W: print the low byte      + 0x4  R: 0 (never busy)
//   CONSOLE_BASE + 0x8  W: bit 0 = pass; ends the simulation
//   EXT_BASE .. EXT_BASE + 2^EXT_AW - 1 : forwarded to the ext_* bus
`default_nettype none
module axi_periph64 #(
    parameter        IDW          = 2,
    parameter        AW           = 31,
    parameter [30:0] CONSOLE_BASE = 31'h4060_0000,
    parameter [30:0] EXT_BASE     = 31'h4100_0000,
    parameter        EXT_AW       = 18
) (
    input  wire            clk,
    input  wire            rst,
    output wire            awready,
    input  wire            awvalid,
    input  wire [IDW-1:0]  awid,
    input  wire [AW-1:0]   awaddr,
    output wire            wready,
    input  wire            wvalid,
    input  wire [63:0]     wdata,
    input  wire [7:0]      wstrb,
    input  wire            wlast,
    input  wire            bready,
    output wire            bvalid,
    output wire [IDW-1:0]  bid,
    output wire            arready,
    input  wire            arvalid,
    input  wire [IDW-1:0]  arid,
    input  wire [AW-1:0]   araddr,
    input  wire [7:0]      arlen,
    input  wire            rready,
    output wire            rvalid,
    output wire [IDW-1:0]  rid,
    output wire [63:0]     rdata,
    output wire            rlast,
    // register bus: req held until ready pulses; rdata valid with ready
    output wire              ext_req,
    output wire              ext_we,
    output wire [EXT_AW-1:0] ext_addr,
    output wire [31:0]       ext_wdata,
    input  wire              ext_ready,
    input  wire [31:0]       ext_rdata,
    // console tap and end of simulation
    output reg               con_valid,
    output reg  [7:0]        con_char,
    output reg               done,
    output reg               pass
);
    localparam [2:0] IDLE = 3'd0, WDATA = 3'd1, EXEC = 3'd2, BRESP = 3'd3, RRESP = 3'd4;
    reg [2:0]      st;
    reg            is_wr;
    reg [IDW-1:0]  id;
    reg [AW-1:0]   addr;
    reg [31:0]     wd, rd;
    reg [7:0]      r_left;
    wire sel_ext = (addr[AW-1:EXT_AW] == EXT_BASE[AW-1:EXT_AW]);
    wire sel_con = (addr[AW-1:8] == CONSOLE_BASE[AW-1:8]);

    assign awready = (st == IDLE);
    assign arready = (st == IDLE) && !awvalid;
    assign wready  = (st == WDATA);
    assign bvalid  = (st == BRESP);
    assign bid     = id;
    assign rvalid  = (st == RRESP);
    assign rid     = id;
    assign rdata   = {rd, rd};                       // either 32-bit lane
    assign rlast   = (st == RRESP) && (r_left == 8'd0);
    assign ext_req   = (st == EXEC) && sel_ext;
    assign ext_we    = is_wr;
    assign ext_addr  = addr[EXT_AW-1:0];
    assign ext_wdata = wd;

    always @(posedge clk) begin
        if (rst) begin
            st <= IDLE; con_valid <= 1'b0; con_char <= 8'd0; done <= 1'b0; pass <= 1'b0;
        end else begin
            con_valid <= 1'b0;
            case (st)
                IDLE: if (awvalid) begin st <= WDATA; is_wr <= 1'b1; id <= awid; addr <= awaddr; end
                      else if (arvalid) begin st <= EXEC; is_wr <= 1'b0; id <= arid; addr <= araddr; r_left <= arlen; end
                WDATA: if (wvalid) begin
                    wd <= (wstrb[3:0] != 4'd0) ? wdata[31:0] : wdata[63:32];
                    if (wlast) st <= EXEC;
                end
                EXEC: begin
                    if (sel_ext) begin
                        if (ext_ready) begin rd <= ext_rdata; st <= is_wr ? BRESP : RRESP; end
                    end else begin
                        rd <= 32'd0;
                        if (sel_con && is_wr && addr[7:0] == 8'h00) begin con_valid <= 1'b1; con_char <= wd[7:0]; end
                        if (sel_con && is_wr && addr[7:0] == 8'h08) begin done <= 1'b1; pass <= wd[0]; end
                        st <= is_wr ? BRESP : RRESP;
                    end
                end
                BRESP: if (bready) st <= IDLE;
                RRESP: if (rready) begin
                    if (r_left == 8'd0) st <= IDLE; else r_left <= r_left - 8'd1;
                end
                default: st <= IDLE;
            endcase
        end
    end
endmodule
`default_nettype wire
