// Self-checking testbench: packed ternary bytes -> strata_trit_unpack -> lamina_gemv
// (-> lamina_scale when TB_SCALE is defined: FP16 group scales, one FP32 rounding).
// Vectors come from memory/tb/run_trit_tb.py (reference model memory/ternary/trit_pack.py).
// Checks every beat the unpacker emits, every result Lamina publishes (one per scale group
// when GROUP_CHUNKS > 0), the counts of both, and the bad-byte counter. Random gaps on the
// input and random stalls on the unpacker's output exercise both handshakes. With TB_SCALE, a
// writer loads each row block's scales into the stage's free bank, and every FP32 result is
// compared with the golden model (npu/model/scale_model.py).
`timescale 1ns/1ps
`include "trit_params.vh"
module tb_trit_chain;
    localparam ROWS = `TB_ROWS, IN_BYTES = `TB_IN_BYTES, LANES = `TB_LANES;
    localparam CHUNKS = `TB_CHUNKS, CHUNK_AW = `TB_CHUNK_AW, LANE_AW = `TB_LANE_AW;
    localparam N = ROWS * LANES;

    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;

    reg  [IN_BYTES*8-1:0] in_mem   [0:`TB_N_IN-1];
    reg  [31:0]           act_mem  [0:`TB_N_ACT-1];
    reg  [ROWS*64+1:0]    beat_mem [0:`TB_N_BEATS-1];
    reg  [N*32-1:0]       y_mem    [0:`TB_N_Y-1];
    initial begin
        $readmemh("in.mem", in_mem);
        $readmemh("act.mem", act_mem);
        $readmemh("beats.mem", beat_mem);
        $readmemh("y.mem", y_mem);
    end

    // activations
    reg                act_we = 1'b0;
    reg [LANE_AW-1:0]  act_lane = 0;
    reg [CHUNK_AW-1:0] act_chunk = 0;
    reg [3:0]          act_word = 0;
    reg [31:0]         act_wdata = 0;

    // unpacker
    reg                start = 1'b0;
    wire               busy, done;
    reg                in_valid = 1'b0;
    wire               in_ready;
    reg [IN_BYTES*8-1:0] in_data = 0;
    wire               u_valid;
    wire [1:0]         u_op;
    wire [ROWS*64-1:0] u_data;
    wire [31:0]        bad;
    reg                stall = 1'b0;
    wire               u_ready = !stall;

    strata_trit_unpack #(.ROWS(ROWS), .IN_BYTES(IN_BYTES)) u_unpack (
        .clk(clk), .rst_n(rst_n),
        .cfg_chunks(`TB_CFG_CHUNKS), .cfg_blocks(`TB_CFG_BLOCKS), .start(start), .busy(busy), .done(done),
        .in_valid(in_valid), .in_ready(in_ready), .in_data(in_data),
        .s_valid(u_valid), .s_ready(u_ready), .s_op(u_op), .s_data(u_data), .stat_bad_bytes(bad));

    wire               y_valid, y_end;
    wire [N*32-1:0]    y_data;
    wire [31:0]        plane_words;
    wire               l_ready;
    lamina_gemv #(.ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS), .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW),
                  .GROUP_CHUNKS(`TB_GROUP)) u_npu (
        .clk(clk), .rst_n(rst_n), .cfg_trunc_shift(3'd0), .cfg_group_chunks(8'd0),
        .act_we(act_we), .act_lane(act_lane), .act_chunk(act_chunk), .act_word(act_word), .act_wdata(act_wdata),
        .s_valid(u_valid && u_ready), .s_ready(l_ready), .s_op(u_op), .s_data(u_data),
        .y_valid(y_valid), .y_data(y_data), .y_end(y_end), .stat_plane_words(plane_words));


    // LFSR for gaps and stalls
    reg [15:0] lfsr = 16'hACE1;
    always @(posedge clk) lfsr <= {lfsr[14:0], lfsr[15] ^ lfsr[13] ^ lfsr[12] ^ lfsr[10]};

    integer n_in = 0, n_beat = 0, n_y = 0, errors = 0, cyc = 0, i, idx;
    reg go = 1'b0;
    reg nogap = 1'b0;                // +nogap: no input gaps, no output stalls (throughput run)
    initial nogap = $test$plusargs("nogap");

`ifdef TB_SCALE
    // ------------------------------------------------------------ FP16 scale stage
    localparam MACS = `TB_MACS, NG_BITS = `TB_NG_BITS, STEP_AW = `TB_STEP_AW, NSTEP = N / MACS;
    reg  [ROWS*16-1:0] sc_mem [0:`TB_N_SC-1];
    reg  [MACS*32-1:0] z_mem  [0:`TB_N_Z-1];
    initial begin
        $readmemh("scales.mem", sc_mem);
        $readmemh("z.mem", z_mem);
    end
    reg                sc_we = 1'b0, sc_bank = 1'b0, sc_publish = 1'b0;
    reg  [NG_BITS-1:0] sc_group = 0, sc_ngm1 = 0;
    reg  [ROWS*16-1:0] sc_wdata = 0;
    wire [1:0]         sc_busy;
    wire               z_valid, z_last;
    wire [STEP_AW-1:0] z_step;
    wire [MACS*32-1:0] z_data;
    wire [4:0]         s_err;
    wire [31:0]        s_blocks;
    lamina_scale #(.ROWS(ROWS), .LANES(LANES), .IN_W(32), .NG_BITS(NG_BITS), .MACS(MACS), .STEP_AW(STEP_AW)) u_scale (
        .clk(clk), .rst_n(rst_n),
        .sc_we(sc_we), .sc_bank(sc_bank), .sc_group(sc_group), .sc_wdata(sc_wdata),
        .sc_publish(sc_publish), .sc_ngroups_m1(sc_ngm1), .sc_busy(sc_busy),
        .y_valid(y_valid), .y_end(y_end), .y_data(y_data),
        .z_valid(z_valid), .z_step(z_step), .z_last(z_last), .z_data(z_data),
        .err(s_err), .stat_blocks(s_blocks));
    integer wb, wg, n_z = 0;
    initial begin : scale_writer
        @(posedge rst_n);
        for (wb = 0; wb < `TB_CFG_BLOCKS; wb = wb + 1) begin
            while (sc_busy[wb % 2]) @(posedge clk);
            for (wg = 0; wg < `TB_GROUPS; wg = wg + 1) begin
                @(negedge clk);
                sc_we = 1'b1; sc_bank = wb % 2; sc_group = wg; sc_wdata = sc_mem[wb * `TB_GROUPS + wg];
            end
            @(negedge clk);
            sc_we = 1'b0;
            sc_publish = 1'b1; sc_bank = wb % 2; sc_ngm1 = `TB_GROUPS - 1;
            @(negedge clk);
            sc_publish = 1'b0;
        end
    end
    always @(posedge clk) begin
        if (rst_n && z_valid) begin
            if (n_z >= `TB_N_Z) begin
                errors = errors + 1;
                if (errors < 5) $display("extra FP32 beat %0d", n_z);
            end else if (z_data !== z_mem[n_z] || z_step != n_z % NSTEP || z_last != (n_z % NSTEP == NSTEP - 1)) begin
                errors = errors + 1;
                if (errors < 5) $display("FP32 beat %0d mismatch: got %h expected %h", n_z, z_data, z_mem[n_z]);
            end
            n_z = n_z + 1;
        end
    end
`endif

    // checkers
    always @(posedge clk) begin
        if (rst_n && u_valid && u_ready) begin
            if (n_beat >= `TB_N_BEATS) begin
                errors = errors + 1;
                if (errors < 5) $display("extra beat %0d op=%0d", n_beat, u_op);
            end else if ({u_op, u_data} !== beat_mem[n_beat]) begin
                errors = errors + 1;
                if (errors < 5) $display("beat %0d mismatch: op %0d expected %0d", n_beat, u_op, beat_mem[n_beat][ROWS*64+1:ROWS*64]);
            end
            n_beat = n_beat + 1;
        end
        if (rst_n && y_valid) begin
            if (n_y >= `TB_N_Y) begin
                errors = errors + 1;
                if (errors < 5) $display("extra result %0d", n_y);
            end else if (y_data !== y_mem[n_y]) begin
                errors = errors + 1;
                if (errors < 5) $display("result %0d mismatch", n_y);
            end
            n_y = n_y + 1;
        end
    end

    initial begin
        repeat (3) @(posedge clk);
        rst_n = 1'b1;
        // load activations: index = (lane*CHUNKS + chunk)*16 + word
        for (i = 0; i < `TB_N_ACT; i = i + 1) begin
            @(negedge clk);
            act_we = 1'b1;
            act_lane = i / (CHUNKS * 16);
            act_chunk = (i / 16) % CHUNKS;
            act_word = i % 16;
            act_wdata = act_mem[i];
        end
        @(negedge clk);
        act_we = 1'b0;
        start = 1'b1;
        @(negedge clk);
        start = 1'b0;
        go = 1'b1;
        while (cyc < 200000 && !(done && n_in == `TB_N_IN)) begin
            @(posedge clk);
            cyc = cyc + 1;
        end
        repeat (20) @(posedge clk);
        if (n_beat != `TB_N_BEATS) begin errors = errors + 1; $display("beats %0d of %0d", n_beat, `TB_N_BEATS); end
        if (n_y != `TB_N_Y) begin errors = errors + 1; $display("results %0d of %0d", n_y, `TB_N_Y); end
        if (bad != `TB_EXP_BAD) begin errors = errors + 1; $display("bad bytes %0d, expected %0d", bad, `TB_EXP_BAD); end
`ifdef TB_SCALE
        if (n_z != `TB_N_Z) begin errors = errors + 1; $display("FP32 beats %0d of %0d", n_z, `TB_N_Z); end
        if (s_blocks != `TB_CFG_BLOCKS || s_err != 5'd0 || sc_busy != 2'b00) begin
            errors = errors + 1;
            $display("scale stage: blocks %0d of %0d, err %b, busy %b", s_blocks, `TB_CFG_BLOCKS, s_err, sc_busy);
        end
`endif
        if (errors == 0)
`ifdef TB_SCALE
            $display("TB_RESULT PASS beats=%0d results=%0d fp32_beats=%0d bad_bytes=%0d cycles=%0d", n_beat, n_y, n_z, bad, cyc);
`else
            $display("TB_RESULT PASS beats=%0d results=%0d bad_bytes=%0d cycles=%0d", n_beat, n_y, bad, cyc);
`endif
        else
            $display("TB_RESULT FAIL errors=%0d beats=%0d/%0d results=%0d/%0d", errors, n_beat, `TB_N_BEATS, n_y, `TB_N_Y);
        $finish;
    end

    // input driver: a new beat may follow in the same edge its predecessor is taken;
    // random gaps (about 1 in 8) and output stalls (about 1 in 16)
    always @(posedge clk) begin
        if (go) begin
            idx = n_in + ((in_valid && in_ready) ? 1 : 0);
            n_in <= idx;
            if ((!in_valid || in_ready) && idx < `TB_N_IN && (nogap || lfsr[7:5] != 3'd0)) begin
                in_valid <= 1'b1;
                in_data  <= in_mem[idx];
            end else if (in_valid && in_ready) begin
                in_valid <= 1'b0;
            end
            stall <= !nogap && (lfsr[3:0] == 4'd0);
        end
    end
endmodule
