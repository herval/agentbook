# Launch plan

Due [[2027-01-15]] · Status [[Status: Doing]]

```choices
Status: To do | Doing:blue | Done:green
```

> 💡 Every number here comes from the budget sheet attached below.

## Steps
{: align=center}

- [x] Write the spec
- [ ] Extract the packages
- > Why MIT
  - Anyone can ship a reader, an editor or a host.

| Package | Owner | Lines |
| --- | --- | ---: |
| core | Ana | 206 |
| sheet | Rui | 5,300 |
{: widths="240,160,120" fills="1,2:green"}

Cost grows with lines: $c = 120 \cdot h$ dollars for $h$ hours.[^1]

```math
\text{total} = \sum_{i} 120\, h_i
```

```mermaid
flowchart LR
  spec[Spec] --> pkgs[Packages] --> hosts[Hosts]
```

[Budget.csv](files/budget.csv)

```ask
Which package should we extract first, and why?
```

[^1]: At the blended rate of 120 dollars an hour.
