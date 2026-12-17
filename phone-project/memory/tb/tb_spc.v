// Self-checking testbench for spc_compress + spc_decompress.
// For every page: (1) the compressor output must equal the stream produced by
// memory/model/spc.py word for word, with matching bit count and tag counters;
// (2) the decompressor, fed that DUT output, must reproduce the original page.
// Random idle gaps exercise both handshakes.
`timescale 1ns/1ps
`include "vectors.vh"
module tb_spc;
    localparam NP = `TB_N_PAGES;

    reg clk = 1'b0;
    always #5 clk = ~clk;
    reg rst_n = 1'b0;

    reg         c_start = 1'b0, c_in_valid = 1'b0, c_in_last = 1'b0;
    reg  [31:0] c_in_data = 32'd0;
    wire        c_in_ready, c_out_valid, c_out_last, c_done;
    wire [31:0] c_out_data;
    wire [15:0] c_total_bits;
    wire [10:0] c_zero, c_exact, c_partial, c_miss;

    spc_compress u_c (
        .clk(clk), .rst_n(rst_n), .start(c_start),
        .in_valid(c_in_valid), .in_ready(c_in_ready), .in_data(c_in_data), .in_last(c_in_last),
        .out_valid(c_out_valid), .out_data(c_out_data), .out_last(c_out_last),
        .done(c_done), .total_bits(c_total_bits),
        .cnt_zero(c_zero), .cnt_exact(c_exact), .cnt_partial(c_partial), .cnt_miss(c_miss));

    reg         d_start = 1'b0, d_in_valid = 1'b0, d_in_last = 1'b0;
    reg  [31:0] d_in_data = 32'd0;
    wire        d_in_ready, d_out_valid, d_out_last, d_done;
    wire [31:0] d_out_data;

    spc_decompress u_d (
        .clk(clk), .rst_n(rst_n), .start(d_start),
        .in_valid(d_in_valid), .in_ready(d_in_ready), .in_data(d_in_data), .in_last(d_in_last),
        .out_valid(d_out_valid), .out_data(d_out_data), .out_last(d_out_last), .done(d_done));

    reg [31:0] pages  [0:NP*1024-1];
    reg [31:0] cexp   [0:`TB_N_CWORDS-1];
    reg [31:0] meta   [0:NP*6-1];     // per page: offset, words, bits, zero, exact, partial (miss = rest)
    reg [31:0] cbuf   [0:1087];       // worst case: 1024 x 34 bits = 1088 words

    integer p, i, errors, guard, off, nwords;
    reg     c_clr = 1'b0, d_clr = 1'b0;

    // ---- monitors: every variable below is written only here (single writer),
    // cleared by c_clr / d_clr from the stimulus process.
    integer c_n = 0, d_n = 0, c_done_seen = 0, d_done_seen = 0, c_last_at = -1, d_last_at = -1;
    integer mon_errors = 0, checked_c = 0, checked_d = 0;
    always @(posedge clk) begin
        if (c_clr) begin
            c_n <= 0; c_done_seen <= 0; c_last_at <= -1;
        end else begin
            if (c_out_valid) begin
                if (c_n < 1088) cbuf[c_n] <= c_out_data;
                if (c_n >= nwords || c_out_data !== cexp[off + c_n]) begin
                    if (mon_errors < 10) $display("ERROR page %0d: compressed word %0d = %h, expected %h", p, c_n, c_out_data, cexp[off + c_n]);
                    mon_errors <= mon_errors + 1;
                end
                if (c_out_last) c_last_at <= c_n;
                c_n <= c_n + 1;
                checked_c <= checked_c + 1;
            end
            if (c_done) c_done_seen <= c_done_seen + 1;
        end
    end
    always @(posedge clk) begin
        if (d_clr) begin
            d_n <= 0; d_done_seen <= 0; d_last_at <= -1;
        end else begin
            if (d_out_valid) begin
                if (d_n >= 1024 || d_out_data !== pages[p*1024 + d_n]) begin
                    if (mon_errors < 10) $display("ERROR page %0d: decompressed word %0d = %h, expected %h", p, d_n, d_out_data, pages[p*1024 + d_n]);
                    mon_errors <= mon_errors + 1;
                end
                if (d_out_last) d_last_at <= d_n;
                d_n <= d_n + 1;
                checked_d <= checked_d + 1;
            end
            if (d_done) d_done_seen <= d_done_seen + 1;
        end
    end

    initial begin
        $readmemh("pages.mem", pages);
        $readmemh("cexp.mem", cexp);
        $readmemh("meta.mem", meta);
        errors = 0; p = 0; off = 0; nwords = 0;
        repeat (4) @(negedge clk);
        rst_n = 1'b1;
        for (p = 0; p < NP; p = p + 1) begin
            off = meta[p*6]; nwords = meta[p*6 + 1];
            // ---------------- compress
            @(negedge clk); c_start = 1'b1; c_clr = 1'b1;
            @(negedge clk); c_start = 1'b0; c_clr = 1'b0;
            i = 0;
            while (i < 1024) begin
                @(negedge clk);
                if (($urandom % 5) == 0) begin
                    c_in_valid = 1'b0;
                end else begin
                    c_in_valid = 1'b1;
                    c_in_data  = pages[p*1024 + i];
                    c_in_last  = (i == 1023);
                    #1;
                    if (c_in_ready) i = i + 1;      // accepted at the coming clock edge
                end
            end
            @(negedge clk); c_in_valid = 1'b0; c_in_last = 1'b0;
            guard = 0;
            while (c_done_seen == 0 && guard < 100) begin @(negedge clk); guard = guard + 1; end
            @(negedge clk);
            if (c_done_seen != 1 || c_n != nwords || c_last_at != nwords - 1) begin
                $display("ERROR page %0d: compressor done=%0d words=%0d (expected %0d) last_at=%0d", p, c_done_seen, c_n, nwords, c_last_at);
                errors = errors + 1;
            end
            if (c_total_bits !== meta[p*6 + 2][15:0] || c_zero !== meta[p*6 + 3][10:0] ||
                c_exact !== meta[p*6 + 4][10:0] || c_partial !== meta[p*6 + 5][10:0] ||
                (c_zero + c_exact + c_partial + c_miss) != 1024) begin
                $display("ERROR page %0d: bits=%0d (expected %0d) tags z/e/p/m=%0d/%0d/%0d/%0d", p, c_total_bits, meta[p*6 + 2],
                         c_zero, c_exact, c_partial, c_miss);
                errors = errors + 1;
            end
            // ---------------- decompress what the DUT compressor produced
            @(negedge clk); d_start = 1'b1; d_clr = 1'b1;
            @(negedge clk); d_start = 1'b0; d_clr = 1'b0;
            i = 0;
            while (i < c_n) begin
                @(negedge clk);
                if (($urandom % 5) == 0) begin
                    d_in_valid = 1'b0;
                end else begin
                    d_in_valid = 1'b1;
                    d_in_data  = cbuf[i];
                    d_in_last  = (i == c_n - 1);
                    #1;
                    if (d_in_ready) i = i + 1;
                end
            end
            @(negedge clk); d_in_valid = 1'b0; d_in_last = 1'b0;
            guard = 0;
            while (d_done_seen == 0 && guard < 1200) begin @(negedge clk); guard = guard + 1; end
            @(negedge clk);
            if (d_done_seen != 1 || d_n != 1024 || d_last_at != 1023) begin
                $display("ERROR page %0d: decompressor done=%0d words=%0d last_at=%0d", p, d_done_seen, d_n, d_last_at);
                errors = errors + 1;
            end
        end
        errors = errors + mon_errors;
        if (errors == 0)
            $display("TB_RESULT PASS pages=%0d compressed_words_checked=%0d page_words_checked=%0d", NP, checked_c, checked_d);
        else
            $display("TB_RESULT FAIL errors=%0d", errors);
        $finish;
    end

    initial begin
        #200000000;
        $display("TB_RESULT FAIL timeout");
        $finish;
    end
endmodule
