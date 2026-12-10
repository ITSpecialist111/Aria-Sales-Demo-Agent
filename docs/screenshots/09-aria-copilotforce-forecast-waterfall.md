# 09 · Copilotforce Executive Forecast & Quota Waterfall (`1280×720`)

**Asset:** `09-aria-copilotforce-forecast-waterfall.png`  
**Skill Archetype:** Official Copilotforce `forecast-narrative` (`tile/meter` + `tile/waterfall` + `tile/datagrid` + `tile/callout`)  
**Design System:** Salesforce SLDS 2 ("Cosmos") × Microsoft 365 Copilot Cowork

## Visual Components
- **Top Quota Attainment Bullet Meter (`#0176D3` / `#032D60`):** Displays Risk-Adjusted Net Landing (`$12.43M`, `92%` of `$13.50M` target) over threshold bands (`Crimson` -> `Amber` -> `Sky`), with `Gross Weighted ($13.96M)` extension and vertical `QUOTA` target pin.
- **6-Column Running-Total Forecast Bridge Waterfall (`#viz-waterfall`):** Vector SVG bridge stepping from `Won QTD ($3.40M)` through `+ Commit (+$4.96M)`, `+ Proposal (+$4.79M)`, `+ Early Wt. (+$810K)`, and `− Gate Risk (-$1.53M)` into `Net Landing ($12.43M)` against the dashed `$13.50M` target line.
- **Swing Deals Roster & Executive Callout:** Lists priority opportunities with probability badges (`COMMIT · 80%`, `AT RISK`) and surfaces the primary quota-gap action.
