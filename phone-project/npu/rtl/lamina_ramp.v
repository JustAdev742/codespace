// lamina_ramp — start-up current ramp for the weight stream (rev B).
//
// Purpose
//   When the NPU goes from idle to one weight beat per clock in a single cycle, its supply
//   current steps by amperes in nanoseconds. Two dips follow (power/pdn/droop_ramp.py, 5 A,
//   rev B rail): the package resonance pulls the rail down 20.3 mV within a few ns, and the
//   regulator, whose loop needs about a microsecond to catch up, lets it sag 12.2 mV after
//   ~1 us (200 kHz loop crossover). Every block on the rail needs margin for the deeper one.
//   This block lets beats through at a duty of k/STEPS, raising k by one every STEP_CYCLES
//   clocks, so the current climbs in STEPS stairs. 8 x 4 clocks (107 ns at 300 MHz) clears
//   only the first dip; 32 x 128 clocks (13.7 us), the default, lets the regulator follow
//   too: 4.3 mV. Cost: about STEPS*STEP_CYCLES/2 beat slots per start (1,984 for 32 x 128,
//   6.6 us), against a weight sweep of tens of milliseconds. A known technique (staggered
//   ramp-up, di/dt throttling); this is the sized, verified instance for Lamina.
//
//   `active` high = the stream has work. Dropping it (idle) re-arms the ramp. `allow` gates the
//   producer's ready (or the consumer's valid) for this cycle.
`default_nettype none
module lamina_ramp #(
    parameter STEPS       = 32,
    parameter STEP_CYCLES = 128
) (
    input  wire clk,
    input  wire rst_n,
    input  wire active,
    output wire allow
);
    localparam LW = $clog2(STEPS + 1);
    localparam CW = (STEP_CYCLES > 1) ? $clog2(STEP_CYCLES) : 1;
    reg [LW-1:0] level;            // 1..STEPS: duty level/STEPS
    reg [LW-1:0] acc;              // phase accumulator, < STEPS
    reg [CW-1:0] tick;
    wire [LW:0]  sum = acc + level;
    assign allow = active && (sum >= STEPS);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            level <= 1; acc <= 0; tick <= 0;
        end else if (!active) begin
            level <= 1; acc <= 0; tick <= 0;
        end else begin
            acc <= (sum >= STEPS) ? sum - STEPS : sum[LW-1:0];
            if (level != STEPS) begin
                if (tick == STEP_CYCLES - 1) begin tick <= 0; level <= level + 1'b1; end
                else tick <= tick + 1'b1;
            end
        end
    end
endmodule
`default_nettype wire
