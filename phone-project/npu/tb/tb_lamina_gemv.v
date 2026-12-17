// Self-checking testbench for lamina_gemv.
// Stimulus and expected results come from npu/model/lamina_model.py.
// Random idle gaps are inserted in the stream to exercise the pipeline control.
`timescale 1ns/1ps
`include "vectors.vh"
module tb_lamina_gemv;
    localparam ROWS     = `TB_ROWS;
    localparam LANES    = `TB_LANES;
    localparam CHUNKS   = `TB_CHUNKS;
    localparam CHUNK_AW = `TB_CHUNK_AW;
    localparam LANE_AW  = `TB_LANE_AW;
    localparam N        = ROWS * LANES;

    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;

    reg                 act_we = 1'b0;
    reg [LANE_AW-1:0]   act_lane = 0;
    reg [CHUNK_AW-1:0]  act_chunk = 0;
    reg [3:0]           act_word = 0;
    reg [31:0]          act_wdata = 0;
    reg                 s_valid = 1'b0;
    reg [1:0]           s_op = 0;
    reg [ROWS*64-1:0]   s_data = 0;
    wire                s_ready;
    wire                y_valid;
    wire [N*32-1:0]     y_data;
    wire [31:0]         stat_plane_words;

    lamina_gemv #(.ROWS(ROWS), .LANES(LANES), .CHUNKS(CHUNKS),
                  .CHUNK_AW(CHUNK_AW), .LANE_AW(LANE_AW)) dut (
        .clk(clk), .rst_n(rst_n), .cfg_trunc_shift(3'd`TB_TRUNC_SHIFT), .cfg_group_chunks(8'd0),
        .act_we(act_we), .act_lane(act_lane), .act_chunk(act_chunk),
        .act_word(act_word), .act_wdata(act_wdata),
        .s_valid(s_valid), .s_ready(s_ready), .s_op(s_op), .s_data(s_data),
        .y_valid(y_valid), .y_data(y_data), .stat_plane_words(stat_plane_words));

    reg [31:0]          act_words [0:`TB_N_ACT-1];
    reg [ROWS*64+1:0]   stream    [0:`TB_N_STREAM-1];
    reg [31:0]          expect_y  [0:`TB_N_EXPECT-1];

    integer i, n, blk, errors, checked;
    initial begin
        $readmemh("act.mem", act_words);
        $readmemh("stream.mem", stream);
        $readmemh("expect.mem", expect_y);
        blk = 0; errors = 0; checked = 0;
        repeat (4) @(negedge clk);
        rst_n = 1'b1;
        for (i = 0; i < `TB_N_ACT; i = i + 1) begin
            @(negedge clk);
            act_we    = 1'b1;
            act_lane  = i / (CHUNKS * 16);
            act_chunk = (i / 16) % CHUNKS;
            act_word  = i % 16;
            act_wdata = act_words[i];
        end
        @(negedge clk);
        act_we = 1'b0;
        for (i = 0; i < `TB_N_STREAM; i = i + 1) begin
            while (($urandom % 4) == 0) begin
                @(negedge clk);
                s_valid = 1'b0;
            end
            @(negedge clk);
            s_valid = 1'b1;
            s_op    = stream[i][ROWS*64+1:ROWS*64];
            s_data  = stream[i][ROWS*64-1:0];
        end
        @(negedge clk);
        s_valid = 1'b0;
        repeat (8) @(posedge clk);
        if (blk != `TB_N_BLOCKS) begin
            $display("ERROR: saw %0d result blocks, expected %0d", blk, `TB_N_BLOCKS);
            errors = errors + 1;
        end
        if (errors == 0)
            $display("TB_RESULT PASS checked=%0d plane_words=%0d", checked, stat_plane_words);
        else
            $display("TB_RESULT FAIL errors=%0d checked=%0d", errors, checked);
        $finish;
    end

    always @(posedge clk) begin
        if (y_valid) begin
            for (n = 0; n < N; n = n + 1) begin
                checked = checked + 1;
                if (y_data[n*32 +: 32] !== expect_y[blk*N + n]) begin
                    errors = errors + 1;
                    if (errors < 10)
                        $display("MISMATCH block %0d index %0d: got %h expected %h",
                                 blk, n, y_data[n*32 +: 32], expect_y[blk*N + n]);
                end
            end
            blk = blk + 1;
        end
    end
endmodule
