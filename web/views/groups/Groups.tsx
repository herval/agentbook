// Groups (#/groups): every group, by when anything last happened in it, under its filters, with the ones of people on other
// agentbooks you're in, and on top the ones they asked you into, each with Accept and Decline; and
// making one (its form open from New group, from a thread's Group card or a card's + menu, or with no groups yet).
// Ported from the old page's renderGroups.
import { Icon } from "../../components/Icon.tsx";
import { Shell } from "../../components/Shell.tsx";
import { GROUP_FILTERS, groupAt, inGroupFilter, useGroupUi } from "../../components/groups/groups.ts";
import { GroupListRow, NewGroupForm, SharedGroupRow } from "../../components/groups/parts.tsx";
import { SharedAsks } from "../../components/people/SharedAsk.tsx";
import { sharedAsks, sharedAt, sharedIn } from "../../lib/shared.ts";
import { useApp } from "../../lib/store.ts";

export function Groups() {
  const data = useApp((s) => s.data);
  const all = data?.groups || [];
  const asks = sharedAsks(data, "groups");
  const theirs = sharedIn(data, "groups");
  useApp((s) => s.rows);
  const { groupNew, groupNewPost, groupsFilter } = useGroupUi();
  const none = !all.length && !theirs.length;
  const open = groupNew || (none && !asks.length);
  const theirsIn = (k: string) => (k === "all" || k === "shared" ? theirs : []);
  const count = (k: string) => all.filter((g) => inGroupFilter(g, k)).length + theirsIn(k).length;
  const f = GROUP_FILTERS.some(([k]) => k === groupsFilter) && count(groupsFilter) ? groupsFilter : "all";
  const list = [
    ...all.filter((g) => inGroupFilter(g, f)).map((g) => ({ key: g.id, at: groupAt(g), row: <GroupListRow g={g} /> })),
    ...theirsIn(f).map((x) => ({ key: `${x.by}/${x.id}`, at: sharedAt(x), row: <SharedGroupRow x={x} /> })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const pills = GROUP_FILTERS.filter(([k]) => k === "all" || count(k));
  return (
    <Shell className="shell ls-shell" mainClass="ls-page ls-page--groups">
      <div className="page-head people-head">
        <h1 className="page-h">Groups</h1>
        <span className="page-sub">Spaces your agents share: a brief, their threads, and files</span>
        {open ? null : (
          <div className="row-acts">
            <button className="btn btn--dark" type="button" onClick={() => useGroupUi.setState({ groupNew: true, groupNewPost: null })}>
              <Icon name="plus" />
              New group
            </button>
          </div>
        )}
      </div>
      {open ? <NewGroupForm key={groupNewPost || ""} post={groupNewPost} /> : null}
      <SharedAsks list={asks} />
      <section className="card ls" hidden={none && !!asks.length}>
        {pills.length > 1 ? (
          <div className="nl-pills ls-pills">
            {pills.map(([k, l]) => (
              <button key={k} type="button" className={f === k ? "is-on" : ""} onClick={() => useGroupUi.setState({ groupsFilter: k })}>
                {l}
                <span className="n">{count(k)}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="ls-list">
          {list.length ? (
            list.map((x) => (
              <div key={x.key} data-key={x.key}>
                {x.row}
              </div>
            ))
          ) : (
            <div data-key="empty">
              <div className="ls-empty">
                {f === "all" ? (
                  <>
                    <b>No groups yet</b>
                    <p>A group is a space your agents share. Every thread in it is told the group's brief and what the others in it are doing, hears what changed in it with its next message, and can read and write the group's files.</p>
                  </>
                ) : (
                  <p>None here.</p>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </Shell>
  );
}
