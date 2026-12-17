// lamina_scale — FP16 group-scale stage after lamina_gemv (rev B ternary path).
//
// Purpose
//   A ternary model stores W[r][c] = t[r][c] * s[r][g], one trit per weight and one FP16
//   scale per row and group of G inputs (Ternary Bonsai: G = 128). lamina_gemv in group mode
//   publishes one integer partial sum per row, lane and group:
//       P[r][l][g] = sum over c in group g of t[r][c] * x[l][c]
//   This stage forms y[r][l] = sum_g s[r][g] * P[r][l][g] and rounds it ONCE to FP32, round
//   to nearest, ties to even. The activation scale is applied downstream.
//
// Exactness
//   A finite FP16 value is m * 2^(sh - 24) with integers m < 2^11 and 0 <= sh <= 29:
//   normal (exponent field e = 1..30): m = 1024 + fraction, sh = e - 1;
//   subnormal (e = 0):                m = fraction,        sh = 0.
//   So every product P * s is an integer multiple of 2^-24, and the stage accumulates
//   P * m * 2^sh in a fixed-point accumulator whose LSB is 2^-24. With |P| <= 2^(IN_W-1)
//   and at most 2^NG_BITS groups per row block, AX = IN_W + 40 + NG_BITS bits hold any
//   sum exactly. The result is therefore the correctly rounded FP32 of the true dot
//   product, independent of group order. (An exact zero is returned as +0.)
//   A non-finite scale (e = 31) is not a valid weight scale: the row's outputs become the
//   quiet NaN 0x7FC00000 for that row block and err[3] is set.
//
// Scale banks (host or DMA side)
//   Two banks, each holding up to 2^NG_BITS words of ROWS x 16 bits: word g carries the
//   scales of group g for every row (row r in bits [16r +: 16]). Write a bank while its
//   sc_busy bit is 0, then raise sc_publish with the row block's group count minus one;
//   sc_busy[b] then stays 1 until that row block's last group has been processed. Row
//   blocks use banks 0, 1, 0, 1, ... in order, so the next block's scales load while the
//   current block streams. A write or publish to a busy bank is refused and sets err[4].
//
// Partial sums (lamina_gemv side)
//   y_valid/y_data exactly as lamina_gemv publishes them (item i = r*LANES + l at
//   [i*IN_W +: IN_W]); y_end is lamina_gemv's end-of-row-block pulse. The stage counts groups
//   against the published group count and checks that y_end arrives with or after a block's
//   last group. The pass of that last group stores the finished exact sums; the FP32
//   conversion runs on them in the next clock, so the multiply-accumulate and the
//   normalise-and-round logic sit in different clock cycles. Each unit's factor and scale
//   are selected a clock ahead and registered, so no multiplexer sits in front of the
//   multiplier either; this changes no output and no timing seen at the ports.
//
// Results
//   One row block gives NSTEP = ROWS*LANES/MACS beats on z: beat z_step carries items
//   z_step*MACS .. z_step*MACS + MACS - 1, item j at [32j +: 32]; z_last marks the final beat.
//   A beat leaves two clocks after the pass that completes it (one in the multiply-accumulate,
//   one in the converter).
//
// Throughput
//   MACS multiply-accumulate units take NSTEP cycles per published group. One group may wait
//   in a pending slot; an event that finds it full is dropped and sets err[0]. lamina_gemv
//   publishes at most one group per GROUP_CHUNKS * (planes per chunk) beats (ternary,
//   G = 128: 4 beats), so NSTEP <= 4 keeps up with full groups; a short final group needs
//   the slack of a smaller NSTEP or of gaps in the stream.
//
// err (sticky until reset): [0] overrun, [1] group with no published scale bank,
//   [2] y_end out of place, [3] non-finite scale used, [4] write or publish to a busy bank.
//
// Written in the same conservative subset as lamina_gemv (Verilator, Icarus, Yosys).
`default_nettype none
module lamina_scale #(
    parameter ROWS    = 8,             // rows, as lamina_gemv
    parameter LANES   = 1,             // lanes, as lamina_gemv
    parameter IN_W    = 32,            // partial-sum width, lamina_gemv ACC_W
    parameter NG_BITS = 4,             // at most 2^NG_BITS groups per row block
    parameter MACS    = ROWS * LANES,  // multiply-accumulate units; must divide ROWS*LANES
    parameter STEP_AW = 1              // >= clog2(ROWS*LANES/MACS), min 1
) (
    input  wire                       clk,
    input  wire                       rst_n,
    // scale banks
    input  wire                       sc_we,
    input  wire                       sc_bank,
    input  wire [NG_BITS-1:0]         sc_group,
    input  wire [ROWS*16-1:0]         sc_wdata,
    input  wire                       sc_publish,
    input  wire [NG_BITS-1:0]         sc_ngroups_m1,
    output wire [1:0]                 sc_busy,
    // partial sums from lamina_gemv (group mode)
    input  wire                       y_valid,
    input  wire                       y_end,
    input  wire [ROWS*LANES*IN_W-1:0] y_data,
    // FP32 results
    output reg                        z_valid,
    output reg  [STEP_AW-1:0]         z_step,
    output reg                        z_last,
    output reg  [MACS*32-1:0]         z_data,
    // status
    output reg  [4:0]                 err,
    output reg  [31:0]                stat_blocks
);
    localparam N     = ROWS * LANES;
    localparam NSTEP = N / MACS;
    localparam NG    = 1 << NG_BITS;
    localparam AX    = IN_W + 40 + NG_BITS;      // exact accumulator width; the converter needs AX <= 128
    localparam [31:0] QNAN = 32'h7FC00000;

    // ---------------------------------------------------------------- FP32 conversion
    // v * 2^-24 rounded once to FP32. Normalise by halving steps (64, 32, ..., 1), which
    // also counts the leading zeros; then keep 24 bits, a guard bit and a sticky bit.
    function [31:0] fp32;
        input [AX-1:0] v;                        // two's complement
        reg            sgn, g, st;
        reg [AX-1:0]   mag, nrm;
        reg [7:0]      lz;
        reg [8:0]      ex;
        reg [24:0]     mr;
        integer        k;
        begin
            sgn = v[AX-1];
            mag = sgn ? (~v + 1'b1) : v;
            nrm = mag;
            lz  = 8'd0;
            for (k = 64; k >= 1; k = k / 2)
                if (k < AX && (nrm >> (AX - k)) == 0) begin
                    nrm = nrm << k;
                    lz  = lz + k;
                end
            ex = AX + 102 - lz;                  // biased exponent of the leading one: (AX-1-lz) - 24 + 127
            mr = {1'b0, nrm[AX-1 -: 24]};
            g  = nrm[AX-25];
            st = |nrm[AX-26:0];
            if (g && (st || mr[0])) mr = mr + 1'b1;
            if (mr[24]) begin
                mr = mr >> 1;
                ex = ex + 1'b1;
            end
            fp32 = (mag == 0) ? 32'd0 : {sgn, ex[7:0], mr[22:0]};
        end
    endfunction

    // ---------------------------------------------------------------- scale banks
    reg  [ROWS*16-1:0] smem [0:2*NG-1];
    reg  [1:0]         busy_q;
    reg  [NG_BITS-1:0] ngm1_0, ngm1_1;
    assign sc_busy = busy_q;
    always @(posedge clk) begin
        if (sc_we && !busy_q[sc_bank]) smem[{sc_bank, sc_group}] <= sc_wdata;
    end

    // ---------------------------------------------------------------- capture position
    reg                cap_bank;
    reg [NG_BITS-1:0]  cap_gi;
    reg                await_end;               // a block's last group came without y_end
    wire               cap_last = (cap_gi == (cap_bank ? ngm1_1 : ngm1_0));

    // ---------------------------------------------------------------- pending slot and active group
    reg                p_valid, p_bank, p_last;
    reg [N*IN_W-1:0]   p_data;
    reg [ROWS*16-1:0]  p_sc;                     // scales read when the group was captured
    reg                a_valid, a_bank, a_last;
    reg [N*IN_W-1:0]   a_data;
    reg [ROWS*16-1:0]  a_sc;
    reg [ROWS-1:0]     a_nan;                    // rows whose block used a non-finite scale
    reg [ROWS-1:0]     nan_acc;
    reg [STEP_AW-1:0]  a_step;
    wire               a_done = a_valid && (a_step == NSTEP - 1);
    wire               move   = p_valid && (!a_valid || a_done);
    wire               cap_ok = y_valid && !(p_valid && !move);   // else the group is dropped (err[0])

    // data registers: no reset needed
    always @(posedge clk) begin
        if (cap_ok) begin
            p_data <= y_data;
            p_sc   <= smem[{cap_bank, cap_gi}];   // a busy bank cannot change, so read it now
        end
        if (move) begin
            a_data <= p_data;
            a_sc   <= p_sc;
        end
    end

    reg  [ROWS-1:0]    p_bad;                    // rows of the pending group with e = 31
    integer            rr;
    always @(*) begin
        for (rr = 0; rr < ROWS; rr = rr + 1)
            p_bad[rr] = (p_sc[rr*16 + 10 +: 5] == 5'd31);
    end

    // ---------------------------------------------------------------- multiply-accumulate units
    reg  [N*AX-1:0]    acc;
    wire [MACS*AX-1:0] mac_sum;
    wire [MACS-1:0]    mac_nan;
    reg                x_valid, x_last;          // converter stage: a block's finished exact sums
    reg  [STEP_AW-1:0] x_step;
    reg  [MACS*AX-1:0] x_sum;
    reg  [MACS-1:0]    x_nan;
    genvar j;
    generate
        for (j = 0; j < MACS; j = j + 1) begin : g_mac
            // Unit j handles item s*MACS + j in step s. Its factor, scale and NaN flag are
            // chosen one clock ahead and registered, so their multiplexers do not sit in front
            // of the multiplier: after a move the next step is step 0 of the group just moved
            // in, otherwise step a_step + 1 of the active group. Outside an active step the
            // registers hold values that nothing reads.
            reg signed [IN_W-1:0] p_sel;
            reg        [15:0]     sc_sel;
            reg                   nan_sel;
            reg        [AX-1:0]   acc_sel;
            integer s, t;
            always @(posedge clk) begin
                if (move) begin
                    p_sel   <= p_data[j*IN_W +: IN_W];
                    sc_sel  <= p_sc[(j / LANES)*16 +: 16];
                    nan_sel <= nan_acc[j / LANES] | p_bad[j / LANES];
                end else begin
                    for (t = 1; t < NSTEP; t = t + 1)
                        if (a_step + 1 == t) begin
                            p_sel   <= a_data[(t*MACS + j)*IN_W +: IN_W];
                            sc_sel  <= a_sc[((t*MACS + j) / LANES)*16 +: 16];
                            nan_sel <= a_nan[(t*MACS + j) / LANES];
                        end
                end
            end
            always @(*) begin                    // this step's accumulator
                acc_sel = 0;
                for (s = 0; s < NSTEP; s = s + 1)
                    if (a_step == s) begin
                        acc_sel = acc[(s*MACS + j)*AX +: AX];
                    end
            end
            wire        sg = sc_sel[15];
            wire [4:0]  e  = sc_sel[14:10];
            wire [10:0] m  = (e == 5'd31) ? 11'd0 : {(e != 5'd0), sc_sel[9:0]};
            wire [4:0]  sh = (e == 5'd0 || e == 5'd31) ? 5'd0 : e - 5'd1;
            wire signed [IN_W+11:0] prod   = p_sel * $signed({1'b0, m});
            wire signed [AX-1:0]    prod_x = prod;
            wire signed [AX-1:0]    mag    = prod_x <<< sh;
            wire signed [AX-1:0]    term   = sg ? -mag : mag;
            wire        [AX-1:0]    sum    = acc_sel + term;
            assign mac_sum[j*AX +: AX] = sum;
            assign mac_nan[j]          = nan_sel;
        end
    endgenerate

    // ---------------------------------------------------------------- control
    reg [1:0] busy_n;
    integer   i;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            busy_q      <= 2'b00;
            ngm1_0      <= {NG_BITS{1'b0}};
            ngm1_1      <= {NG_BITS{1'b0}};
            cap_bank    <= 1'b0;
            cap_gi      <= {NG_BITS{1'b0}};
            await_end   <= 1'b0;
            p_valid     <= 1'b0;
            p_bank      <= 1'b0;
            p_last      <= 1'b0;
            a_valid     <= 1'b0;
            a_bank      <= 1'b0;
            a_last      <= 1'b0;
            a_step      <= {STEP_AW{1'b0}};
            a_nan       <= {ROWS{1'b0}};
            nan_acc     <= {ROWS{1'b0}};
            acc         <= {N*AX{1'b0}};
            z_valid     <= 1'b0;
            z_step      <= {STEP_AW{1'b0}};
            z_last      <= 1'b0;
            z_data      <= {MACS*32{1'b0}};
            x_valid     <= 1'b0;
            x_step      <= {STEP_AW{1'b0}};
            x_last      <= 1'b0;
            x_sum       <= {MACS*AX{1'b0}};
            x_nan       <= {MACS{1'b0}};
            err         <= 5'd0;
            stat_blocks <= 32'd0;
        end else begin
            z_valid <= 1'b0;
            z_last  <= 1'b0;
            x_valid <= 1'b0;
            x_last  <= 1'b0;

            // banks: a publish sets busy, the end of a block's last group clears it
            busy_n = busy_q;
            if (a_done && a_last) busy_n[a_bank] = 1'b0;
            if (sc_publish && !busy_q[sc_bank]) begin
                busy_n[sc_bank] = 1'b1;
                if (sc_bank) ngm1_1 <= sc_ngroups_m1;
                else         ngm1_0 <= sc_ngroups_m1;
            end
            if ((sc_we || sc_publish) && busy_q[sc_bank]) err[4] <= 1'b1;
            busy_q <= busy_n;

            // capture a published group, or check a lone y_end
            if (y_valid) begin
                if (!busy_q[cap_bank])  err[1] <= 1'b1;
                if (await_end)          err[2] <= 1'b1;   // the previous block never ended
                if (y_end && !cap_last) err[2] <= 1'b1;   // ended before its last group
                if (cap_ok) begin
                    p_valid <= 1'b1;
                    p_bank  <= cap_bank;
                    p_last  <= cap_last;
                end else begin
                    err[0]  <= 1'b1;                      // overrun: this group is lost
                end
                if (cap_last) begin
                    cap_gi   <= {NG_BITS{1'b0}};
                    cap_bank <= ~cap_bank;
                end else begin
                    cap_gi   <= cap_gi + 1'b1;
                end
                await_end <= cap_last && !y_end;
            end else begin
                if (move) p_valid <= 1'b0;
                if (y_end) begin
                    if (!await_end) err[2] <= 1'b1;
                    await_end <= 1'b0;
                end
            end

            // active group: NSTEP steps of MACS items
            if (move) begin
                a_valid <= 1'b1;
                a_bank  <= p_bank;
                a_last  <= p_last;
                a_step  <= {STEP_AW{1'b0}};
                a_nan   <= nan_acc | p_bad;
                nan_acc <= p_last ? {ROWS{1'b0}} : (nan_acc | p_bad);
                if (|p_bad) err[3] <= 1'b1;
            end else if (a_done) begin
                a_valid <= 1'b0;
            end else if (a_valid) begin
                a_step  <= a_step + 1'b1;
            end

            if (a_valid) begin
                for (i = 0; i < N; i = i + 1)
                    if (a_step == i / MACS)
                        acc[i*AX +: AX] <= a_last ? {AX{1'b0}} : mac_sum[(i % MACS)*AX +: AX];
                if (a_last) begin                // the block's sums are final: to the converter
                    x_valid <= 1'b1;
                    x_step  <= a_step;
                    x_last  <= a_done;
                    x_sum   <= mac_sum;
                    x_nan   <= mac_nan;
                end
            end

            // FP32 conversion, one clock after the multiply-accumulate pass
            if (x_valid) begin
                z_valid <= 1'b1;
                z_step  <= x_step;
                z_last  <= x_last;
                for (i = 0; i < MACS; i = i + 1)
                    z_data[i*32 +: 32] <= x_nan[i] ? QNAN : fp32(x_sum[i*AX +: AX]);
                if (x_last) stat_blocks <= stat_blocks + 32'd1;
            end
        end
    end
endmodule
`default_nettype wire
