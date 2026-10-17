# lmu_enduro_strategist
Strategy optimizer for endurance races (>1h) on Le Mans Ultimate
You can enter race parameters manually in the parameters box, or import result XML files from practice/race sessions to get a realistic(ish) estimate of VE usage and laptime.

Currently, tire wear is ignored for simplicity, but the goal is to add that as a parameter for predicting lap times Soon(tm)

## How to use

1. Visit nitin95.github.io/lmu_enduro_strategist
2. For hardcoded (no XML data) mode:
    - Enter race parameters in the box with the same name.
    - Hit Calculate to get VE usage/laptime in the VE & Fuel panel, and a grid of how many stints to expect under the Stint Grid panel
    - If everything looks good, hit Run GA Solver to generate plans A, B and C.
3. For data-driven (with XML data) mode:
    - Go to the Data & Team panel, and import XML data using Browse..
        (note: You can upload multiple XMLs. Each one adds up on top of the other.)
    - The website will automatically detect outlier laps (in/out laps, sBinnalas etc.) and you have the option of removing or keeping them. I recommend hitting Discard Checked & Continue as these laps mess up the predictive model.
    - Select the track from the drop-down menu
    - Select drivers (use Ctrl-click or Cmd-click for multiple)
    - Hit Build Team Interpolator
    - If that runs without errors, verify race length in the Race Parameters panel and hit Run GA Solver
4. Analyzing strategies:
    - Plan A: Balls to the wall, no fuel save.
    - Plan B: Same number of stops as Plan A, but with fuel save to potentially minimize pit losses
    - Plan C: One stop less than Plan A.
    - Debug logs can be found in the Strat Solver panel.
    - If a plan is infeasible with the selected parameters, it is omitted while other available plans are still returned.
    - If Plan C doesn't compute, that usually means the solver cannot find a reasonable fuel save strat to hit one less stop.
    - Note that strategies don't have to be run in the exact same order as generated, it's only the best in terms of overall time.
