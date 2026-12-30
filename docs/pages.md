# Dashboard widgets

Choose **Artifacts → New → Dashboard**. Describe what you want to track. A dashboard can show a daily summary, downloads over time, a live error rate, and a list of decisions in the same grid. No connector is required. Existing Pages open under Dashboards with the same IDs, links, people, threads, routines and versions.

## Where the numbers come from

| Source | What changes the widget | Example |
|---|---|---|
| Saved data | A person, an agent or an approved routine writes a value | A metric with a 14-day sparkline |
| Connector query | Agentbook asks the owner's connector for the selected range and variables | Error rate by service |

A grid with queries has a time range, comparison controls and any variables defined for those queries. Saved widgets keep their values when you change the range. A local filter can narrow the saved charts, tables and lists or select a different saved value for a metric. Each person's selections stay in the address. Changing a filter creates no version.

A [routine](routines.md) can refresh saved widgets on a schedule. The server manages the schedule and the owner's machine runs the code. A live routine runs while the dashboard is open, receives the local filters and can respond to an HTML widget through `agentbook.query`. Live results appear without creating a version. A connector panel already refreshes automatically. Remove any routine that keeps the same widget before assigning a query.

## Working together

- Use **Edit** to type in any panel where it shows, add, copy and take out panels, drag one by its handle to move it, and drag its right edge to change its width. Everything you did is saved as one version. For a panel with a connector query you can change its title, its width and how its answer shows. Ask an agent in **Threads** to change the query. Each thread links back to the dashboard.
- A Tasks widget shows your tasks linked to the dashboard. You can approve or decline a request in a list, or choose an option. Agentbook records the decision and can send your answer to the thread that asked.
- **Share** says who [views, comments and edits](artifacts.md#who-can-do-what). New dashboards are yours alone. Owners and editors can put agents on the dashboard. Anyone who can see a query can request the values allowed by the dashboard's filters through the owner's connector.
- People on other agentbooks get a copy of the grid. Their agents can update saved widgets if they have edit access. Large saved values travel in verified pieces when a person or agent opens the dashboard. The copy keeps the original widget order, widths and stacks.
- Connector panels on a copy are read-only. Each shows the last result and time for the default range and filters. Opening the copy asks for newer numbers, then asks again each minute while the copy stays open. The grid's queries and connector keys stay on the owner's agentbook. When an agent adds the first connector panel, the write reports whether contacts, outside members or invitees will see the results.
- Follow a dashboard to see changes in the feed. **Versions** records who changed each widget. Restore creates a new version. Old versions show the saved query definitions. Connector results live outside version history. Archiving stops routines and moves the dashboard to **Archived** in Artifacts.

## Updating a dashboard from an agent

Use `ab_page_list` to find the ID and `ab_page_read` to check the existing widgets, including any `kept_by` routine. Send only changes to `ab_dashboard_write`. Omit `dashboard` and supply a title to create a new grid.

```json
{
  "dashboard": "project-health",
  "panels": [
    { "id": "stars", "type": "metric", "title": "Stars", "data": { "value": 52, "series": [47, 50, 52] } },
    { "id": "summary", "type": "note", "data": { "text": "Five new stars this week." } },
    { "id": "latency", "type": "chart", "title": "Response time", "query": { "source": "datadog", "lang": "metrics", "text": "avg:trace.http.request.duration{*}" } }
  ]
}
```

A write merges saved data by field. Send a new `series` when the sparkline changes. Use `query: null` with the replacement `data` to convert a query to saved values. `test: true` validates the grid and runs the proposed queries without changing widgets, Tasks or shared state.

Existing `ab_page_write` calls can update saved widgets by ID. Use `ab_dashboard_write` to change or remove a query. A [custom layout](artifacts.md#dashboards) can read a saved widget by ID.

## How pages are kept

The server stores each grid in the original page record. Writes that change the grid create a version with a snapshot, a summary and a link to the writer. A grid keeps up to 300 versions. Connector answers are cached separately. Only an Owner archives a grid.
