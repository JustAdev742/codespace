// Checks the single-tree lamina_dot64 against the original two-tree form and
// against a behavioural sum, on corner patterns and random vectors.
`timescale 1ns/1ps
module tb_dot64_equiv;
    parameter ACT_W = 8;
    parameter N_RANDOM = 20000;
    reg  [63:0] m, s;
    reg  [64*ACT_W-1:0] x;
    wire signed [ACT_W+6:0] t_single, t_dual;
    lamina_dot64 #(.ACT_W(ACT_W), .SINGLE_TREE(1)) u_single (.m(m), .s(s), .x(x), .t(t_single));
    lamina_dot64 #(.ACT_W(ACT_W), .SINGLE_TREE(0)) u_dual   (.m(m), .s(s), .x(x), .t(t_dual));

    integer errors, checked, i, j, k, seed;
    reg signed [ACT_W+6:0] ref_t;
    reg signed [ACT_W-1:0] xj;

    task check;
        begin
            ref_t = 0;
            for (j = 0; j < 64; j = j + 1) begin
                xj = x[j*ACT_W +: ACT_W];
                if (m[j]) ref_t = s[j] ? ref_t - xj : ref_t + xj;
            end
            #1;
            checked = checked + 1;
            if (t_single !== ref_t || t_dual !== ref_t) begin
                errors = errors + 1;
                if (errors <= 5) $display("MISMATCH m=%h s=%h single=%0d dual=%0d ref=%0d", m, s, t_single, t_dual, ref_t);
            end
        end
    endtask

    initial begin
        errors = 0; checked = 0; seed = 32'h5eed1234;
        // corners: every activation at an extreme, every sign/mask combination of interest
        for (k = 0; k < 4; k = k + 1) begin
            for (j = 0; j < 64; j = j + 1)
                x[j*ACT_W +: ACT_W] = (k == 0) ? {1'b1, {(ACT_W-1){1'b0}}} :      // most negative
                                      (k == 1) ? {1'b0, {(ACT_W-1){1'b1}}} :      // most positive
                                      (k == 2) ? {ACT_W{1'b1}} : {ACT_W{1'b0}};   // -1, 0
            m = {64{1'b1}}; s = 64'b0;          check;
            m = {64{1'b1}}; s = {64{1'b1}};     check;
            m = {64{1'b1}}; s = {32{2'b10}};    check;
            m = {32{2'b01}}; s = {32{2'b10}};   check;
            m = 64'b0;      s = {64{1'b1}};     check;
            for (i = 0; i < 64; i = i + 1) begin
                m = 64'b1 << i; s = 64'b0;      check;
                m = 64'b1 << i; s = 64'b1 << i; check;
            end
        end
        for (i = 0; i < N_RANDOM; i = i + 1) begin
            m = {$random(seed), $random(seed)};
            s = {$random(seed), $random(seed)};
            for (j = 0; j < 16; j = j + 1) x[j*32 +: 32] = $random(seed);
            if (i % 7 == 0) m = m | {$random(seed), $random(seed)};   // denser masks
            if (i % 11 == 0) for (j = 0; j < 64; j = j + 4) x[j*ACT_W +: ACT_W] = {1'b1, {(ACT_W-1){1'b0}}};
            check;
        end
        if (errors == 0) $display("TB_RESULT PASS checked=%0d", checked);
        else             $display("TB_RESULT FAIL errors=%0d checked=%0d", errors, checked);
        $finish;
    end
endmodule
