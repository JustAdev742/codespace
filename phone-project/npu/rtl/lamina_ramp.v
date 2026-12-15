// lamina_ramp — start-up current ramp for the weight stream (rev B).
//
// Purpose
//   When the NPU goes from idle to one weight beat per clock in a single cycle, its supply
//   current steps by amperes in nanoseconds and the package resonance pulls the rail down
//   ("first droop"; power/pdn/droop_ramp.py: 20.3 mV for a 5 A step, 12.8 mV once the step
//   takes 10 ns or more). Every block on the rail then needs that much extra voltage margin.
//   This block lets beats through at a duty of k/STEPS, raising k by one every STEP_CYCLES
//   clocks, so the current climbs in STEPS stairs (8 x 4 clocks = 107 ns at 300 MHz) and the
//   first droop is not excited. Cost: about STEPS*STEP_CYCLES/2 beat slots per start, against
//   bursts of thousands of beats. A known technique (staggered ramp-up, di/dt throttling);
//   this is the sized, verified instance for Lamina.
//
//   `active` high = the stream has work. Dropping it (idle) re-arms the ramp. `allow` gates the
//   producer's ready (or the consumer's valid) for this cycle.
`default_nettype none
module lamina_ramp #(
    parameter STEPS       = 8,
    parameter STEP_CYCLES = 4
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
