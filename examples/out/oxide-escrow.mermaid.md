**Oxide: where the tokens are**

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  depositor["Depositor"]
  portal[("OxidePortal<br/>escrow")]
  executor["Executor<br/>named in the withdrawal"]
  recipient["Recipient"]
  prover["First prover"]
  subsidy["ProverSubsidy<br/>owner-funded"]
  depositor -->|"deposit()"| portal
  portal -->|"amount - proverTip"| executor
  executor -->|"per user payload"| recipient
  portal -->|"claimProverTips"| prover
  subsidy -.->|"subsidy"| prover
  style depositor fill:#ffffff,stroke:#1e1e1e
  style portal fill:#ffec99,stroke:#f08c00
  style executor fill:#ffffff,stroke:#1e1e1e
  style recipient fill:#ffffff,stroke:#1e1e1e
  style prover fill:#ffffff,stroke:#1e1e1e
  style subsidy fill:#e9ecef,stroke:#868e96
  linkStyle 1 stroke:#2f9e44
  linkStyle 2 stroke:#2f9e44
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
