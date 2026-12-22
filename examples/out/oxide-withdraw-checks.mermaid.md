**Oxide: what the portal checks before it pays a withdrawal**

```mermaid
---
config:
  look: handDrawn
---
flowchart TB
  n_call(["withdraw() on L1"])
  outbox{"L2-to-L1 message<br/>in the outbox?"}
  cosig{"co-signed by a<br/>registered enclave?"}
  proven{"archive root from a<br/>proven checkpoint?"}
  fresh{"withdrawalId<br/>never used?"}
  pay["pay amount - proverTip<br/>to the executor"]
  execute["executor pays<br/>the recipient"]
  revert["revert: the withdrawal<br/>stays pending"]
  n_call --> outbox
  outbox -->|"yes"| cosig
  cosig -->|"yes"| proven
  proven -->|"yes"| fresh
  fresh -->|"yes"| pay
  pay --> execute
  outbox -->|"no"| revert
  cosig -->|"no"| revert
  proven -->|"no"| revert
  fresh -->|"no"| revert
  style n_call fill:#a5d8ff,stroke:#1971c2
  style outbox fill:#ffec99,stroke:#f08c00
  style cosig fill:#ffec99,stroke:#f08c00
  style proven fill:#ffec99,stroke:#f08c00
  style fresh fill:#ffec99,stroke:#f08c00
  style pay fill:#b2f2bb,stroke:#2f9e44
  style execute fill:#b2f2bb,stroke:#2f9e44
  style revert fill:#ffc9c9,stroke:#e03131
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
