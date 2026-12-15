// Testbench for the prototype SoC: runs the firmware to completion and relays its console.
`timescale 1ns/1ps
`include "soc_params.vh"
`ifndef SOC_TERNARY
`define SOC_TERNARY 0
`endif
module tb_proto_soc;
    reg clk = 1'b0;
    always #20 clk = ~clk;          // 25 MHz
    reg rst_n = 1'b0;
    wire uart_txd, dbg_char_valid, done, pass;
    wire [7:0] dbg_char;
    strata_proto_soc #(.FIRMWARE("firmware.hex"), .FLASH_IMAGE("flash.hex"), .ROWS(`SOC_ROWS), .LANES(`SOC_LANES),
                       .CHUNKS(`SOC_CHUNKS), .CHUNK_AW(`SOC_CHUNK_AW), .LANE_AW(`SOC_LANE_AW), .TRACKS(`SOC_TRACKS),
                       .PAGE_BEATS(`SOC_PAGE_BEATS), .NPAGES(`SOC_NPAGES), .CLKS_PER_BIT(4),
                       .TERNARY(`SOC_TERNARY)) u_soc (
        .clk(clk), .rst_n(rst_n), .uart_txd(uart_txd), .dbg_char_valid(dbg_char_valid), .dbg_char(dbg_char),
        .done(done), .pass(pass));
    integer cycles = 0;
    always @(posedge clk) begin
        cycles <= cycles + 1;
        if (dbg_char_valid) $write("%c", dbg_char);
        if (done) begin
            if (pass) $display("TB_RESULT PASS cycles=%0d", cycles);
            else      $display("TB_RESULT FAIL firmware reported failure, cycles=%0d", cycles);
            $finish;
        end
        if (cycles > 20000000) begin $display("TB_RESULT FAIL timeout"); $finish; end
    end
    initial begin repeat (5) @(negedge clk); rst_n = 1'b1; end
endmodule
