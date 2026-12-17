// Self-checking testbench for lamina_scale (vectors from npu/tb/run_scale_tb.py, golden model
// npu/model/scale_model.py). A writer process fills the two scale banks as they free up and
// publishes each block's group count; a driver issues the partial-sum groups with a minimum
// spacing, random extra gaps and both ways a row block can end (y_end with its last group, or
// alone some cycles later). Every FP32 result beat is compared with the golden model, then the
// block count, the bank flags and the sticky error bits. Error cases inject one protocol fault.
`timescale 1ns/1ps
`include "scale_params.vh"
module tb_lamina_scale;
    localparam ROWS = `TB_ROWS, LANES = `TB_LANES, MACS = `TB_MACS;
    localparam NG_BITS = `TB_NG_BITS, STEP_AW = `TB_STEP_AW, IN_W = 32;
    localparam N = ROWS * LANES, NSTEP = N / MACS;

    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;

    reg [NG_BITS-1:0] blk_mem [0:`TB_N_BLOCKS-1];   // groups - 1, per block
    reg [ROWS*16-1:0] sc_mem  [0:`TB_N_SC-1];       // scale words, block after block
    reg [N*IN_W+1:0]  ev_mem  [0:`TB_N_EV-1];       // {lone y_end after, y_end with, sums}
    reg [MACS*32-1:0] z_mem   [0:`TB_N_ZMEM-1];
    initial begin
        $readmemh("blocks.mem", blk_mem);
        $readmemh("scales.mem", sc_mem);
        $readmemh("events.mem", ev_mem);
        $readmemh("z.mem", z_mem);
    end

    reg                sc_we = 1'b0, sc_bank = 1'b0, sc_publish = 1'b0;
    reg [NG_BITS-1:0]  sc_group = 0, sc_ngm1 = 0;
    reg [ROWS*16-1:0]  sc_wdata = 0;
    wire [1:0]         sc_busy;
    reg                y_valid = 1'b0, y_end = 1'b0;
    reg [N*IN_W-1:0]   y_data = 0;
    wire               z_valid, z_last;
    wire [STEP_AW-1:0] z_step;
    wire [MACS*32-1:0] z_data;
    wire [4:0]         err;
    wire [31:0]        stat_blocks;

    lamina_scale #(.ROWS(ROWS), .LANES(LANES), .IN_W(IN_W), .NG_BITS(NG_BITS), .MACS(MACS), .STEP_AW(STEP_AW)) dut (
        .clk(clk), .rst_n(rst_n),
        .sc_we(sc_we), .sc_bank(sc_bank), .sc_group(sc_group), .sc_wdata(sc_wdata),
        .sc_publish(sc_publish), .sc_ngroups_m1(sc_ngm1), .sc_busy(sc_busy),
        .y_valid(y_valid), .y_end(y_end), .y_data(y_data),
        .z_valid(z_valid), .z_step(z_step), .z_last(z_last), .z_data(z_data),
        .err(err), .stat_blocks(stat_blocks));

    reg [15:0] lfsr = 16'hACE1;
    always @(posedge clk) lfsr <= {lfsr[14:0], lfsr[15] ^ lfsr[13] ^ lfsr[12] ^ lfsr[10]};
    reg nogap = 1'b0;                 // +nogap: no random gaps (throughput run)
    initial begin
        nogap = $test$plusargs("nogap");
`ifdef TB_FORCE_NOGAP
        nogap = 1'b1;
`endif
    end

    integer pubs0 = 0, pubs1 = 0, n_z = 0, errors = 0, cyc = 0;
    reg     wr_done = 1'b0, ev_done = 1'b0;

    // ------------------------------------------------------------ writer: fill a free bank, publish
    integer wb, wg, wi;
    initial begin : writer
        wi = 0;
        @(posedge rst_n);
        repeat (`TB_WR_DELAY) @(posedge clk);
        for (wb = 0; wb < `TB_N_BLOCKS; wb = wb + 1) begin
            if (!(`TB_WR_BUSY && wb == 2))                 // error case: block 2 ignores the busy flag
                while (sc_busy[wb % 2]) @(posedge clk);
            for (wg = 0; wg <= blk_mem[wb]; wg = wg + 1) begin
                @(negedge clk);
                while (!nogap && lfsr[6:4] == 3'd0) begin
                    sc_we = 1'b0;
                    @(negedge clk);
                end
                sc_we = 1'b1; sc_bank = wb % 2; sc_group = wg; sc_wdata = sc_mem[wi];
                wi = wi + 1;
            end
            @(negedge clk);
            sc_we = 1'b0;
            sc_publish = 1'b1; sc_bank = wb % 2; sc_ngm1 = blk_mem[wb];
            @(negedge clk);
            sc_publish = 1'b0;
            if (wb % 2) pubs1 = pubs1 + 1; else pubs0 = pubs0 + 1;
        end
        wr_done = 1'b1;
    end

    // ------------------------------------------------------------ driver: groups of each block
    integer eb, ee, ei, k;
    initial begin : driver
        ei = 0;
        @(posedge rst_n);
        repeat (2) @(posedge clk);
        for (eb = 0; eb < `TB_N_BLOCKS; eb = eb + 1) begin
            if (!`TB_NO_WAIT)
                while (((eb % 2) ? pubs1 : pubs0) <= eb / 2) begin
                    @(negedge clk);
                    y_valid = 1'b0; y_end = 1'b0;
                end
            for (ee = 0; ee <= blk_mem[eb]; ee = ee + 1) begin
                for (k = 1; k < `TB_GAP; k = k + 1) begin
                    @(negedge clk);
                    y_valid = 1'b0; y_end = 1'b0;
                end
                while (!nogap && lfsr[2:0] == 3'd0) begin
                    @(negedge clk);
                    y_valid = 1'b0; y_end = 1'b0;
                end
                @(negedge clk);
                y_valid = 1'b1;
                y_data  = ev_mem[ei][N*IN_W-1:0];
                y_end   = ev_mem[ei][N*IN_W];
                if (ev_mem[ei][N*IN_W+1]) begin              // lone y_end, TB_END_GAP cycles later
                    for (k = 1; k < `TB_END_GAP; k = k + 1) begin
                        @(negedge clk);
                        y_valid = 1'b0; y_end = 1'b0;
                    end
                    @(negedge clk);
                    y_valid = 1'b0; y_end = 1'b1;
                end
                ei = ei + 1;
            end
        end
        @(negedge clk);
        y_valid = 1'b0; y_end = 1'b0;
        ev_done = 1'b1;
    end

    // ------------------------------------------------------------ checker
    always @(posedge clk) begin
        cyc = cyc + 1;
        if (rst_n && z_valid) begin
            if (n_z >= `TB_N_Z) begin
                if (`TB_CHECK_Z) begin
                    errors = errors + 1;
                    if (errors < 5) $display("extra result beat %0d", n_z);
                end
            end else if (`TB_CHECK_Z && (z_data !== z_mem[n_z] || z_step != n_z % NSTEP
                                         || z_last != (n_z % NSTEP == NSTEP - 1))) begin
                errors = errors + 1;
                if (errors < 5) $display("beat %0d mismatch: got %h expected %h (step %0d last %0d)",
                                         n_z, z_data, z_mem[n_z], z_step, z_last);
            end
            n_z = n_z + 1;
        end
    end

    initial begin
        repeat (3) @(posedge clk);
        rst_n = 1'b1;
        while (!ev_done && cyc < `TB_LIMIT) @(posedge clk);
        repeat (40) @(posedge clk);
        if (`TB_CHECK_Z) begin
            if (n_z != `TB_N_Z) begin errors = errors + 1; $display("result beats %0d of %0d", n_z, `TB_N_Z); end
            if (stat_blocks != `TB_N_BLOCKS) begin errors = errors + 1; $display("blocks %0d of %0d", stat_blocks, `TB_N_BLOCKS); end
            if (sc_busy != 2'b00 || !wr_done) begin errors = errors + 1; $display("banks still busy %b / writer done %0d", sc_busy, wr_done); end
        end
        if (`TB_EXP_ERR == 0 ? (err != 5'd0) : ((err & `TB_EXP_ERR) != `TB_EXP_ERR)) begin
            errors = errors + 1;
            $display("err %b, expected %b", err, `TB_EXP_ERR);
        end
        if (errors == 0)
            $display("TB_RESULT PASS beats=%0d blocks=%0d err=%b cycles=%0d", n_z, stat_blocks, err, cyc);
        else
            $display("TB_RESULT FAIL errors=%0d beats=%0d/%0d blocks=%0d err=%b", errors, n_z, `TB_N_Z, stat_blocks, err);
        $finish;
    end
endmodule
