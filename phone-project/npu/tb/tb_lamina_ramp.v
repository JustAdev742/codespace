// Cycle-exact check of lamina_ramp against the Python model (npu/tb/run_ramp_tb.py):
// two bursts separated by an idle gap, so re-arming is checked too.
`timescale 1ns/1ps
`include "ramp_params.vh"
module tb_lamina_ramp;
    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;
    reg [1:0] stim [0:`N_CYC-1];          // {active, expected allow}
    initial $readmemb("ramp.mem", stim);
    reg active = 1'b0;
    wire allow;
    lamina_ramp #(.STEPS(`STEPS), .STEP_CYCLES(`STEP_CYCLES)) dut (.clk(clk), .rst_n(rst_n), .active(active), .allow(allow));
    integer i, errors = 0, allowed = 0;
    initial begin
        repeat (2) @(posedge clk);
        rst_n = 1'b1;
        for (i = 0; i < `N_CYC; i = i + 1) begin
            @(negedge clk);
            active = stim[i][1];
            #1;
            if (allow !== stim[i][0]) begin
                errors = errors + 1;
                if (errors < 4) $display("cycle %0d: allow %b, expected %b", i, allow, stim[i][0]);
            end
            allowed = allowed + allow;
        end
        if (errors == 0) $display("TB_RESULT PASS cycles=%0d allowed=%0d", `N_CYC, allowed);
        else $display("TB_RESULT FAIL errors=%0d", errors);
        $finish;
    end
endmodule
