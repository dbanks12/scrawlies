**Oxide: tokens move (green), signatures and proofs flow (dashed)**

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  subgraph l1["Ethereum (L1)"]
    direction LR
    depositor["Depositor"]
    portal[("OxidePortal<br/>escrow for every L2 note")]
    registry["TeeRegistry<br/>registered enclaves"]
    rollup["Rollup + Outbox<br/>proven checkpoints"]
    executor["Executor<br/>named in the message"]
    recipient["Recipient"]
    prover["First prover"]
    subsidy["ProverSubsidy<br/>owner-funded"]
  end
  subgraph l2["Aztec (L2): OxideToken"]
    direction LR
    alice("Alice's notes")
    bob("Bob's notes")
  end
  subgraph nitro["AWS Nitro"]
    direction LR
    enclave["Enclave<br/>stateless: amounts balance,<br/>signs validity conditions"]
  end
  depositor -->|"1 deposit()"| portal
  portal -->|"2 L1-to-L2 message"| alice
  alice -->|"3 transfer"| bob
  bob -->|"4 withdraw: L2-to-L1 message"| rollup
  portal -->|"5 amount - proverTip"| executor
  executor -->|"6 per user payload"| recipient
  portal -->|"7 claimProverTips"| prover
  subsidy -->|"subsidy"| prover
  enclave -.->|"signs new notes"| l2
  enclave -.->|"co-signs the withdrawal"| rollup
  rollup -.->|"outbox + proven archive"| portal
  registry -.->|"enclave keys"| portal
  registry ~~~ rollup
  prover ~~~ executor
  style depositor fill:#ffffff,stroke:#1e1e1e
  style portal fill:#ffec99,stroke:#f08c00
  style registry fill:#e9ecef,stroke:#868e96
  style rollup fill:#e9ecef,stroke:#868e96
  style executor fill:#ffffff,stroke:#1e1e1e
  style recipient fill:#ffffff,stroke:#1e1e1e
  style prover fill:#ffffff,stroke:#1e1e1e
  style subsidy fill:#e9ecef,stroke:#868e96
  style l1 fill:#f8f9fa,stroke:#868e96,stroke-dasharray:5 5
  style alice fill:#a5d8ff,stroke:#1971c2
  style bob fill:#a5d8ff,stroke:#1971c2
  style l2 fill:#e7f5ff,stroke:#1971c2,stroke-dasharray:5 5
  style enclave fill:#ffd8a8,stroke:#e8590c
  style nitro fill:#fff4e6,stroke:#e8590c,stroke-dasharray:5 5
  linkStyle 0 stroke:#2f9e44,stroke-width:2px
  linkStyle 1 stroke:#2f9e44,stroke-width:2px
  linkStyle 2 stroke:#2f9e44,stroke-width:2px
  linkStyle 3 stroke:#2f9e44,stroke-width:2px
  linkStyle 4 stroke:#2f9e44,stroke-width:2px
  linkStyle 5 stroke:#2f9e44,stroke-width:2px
  linkStyle 6 stroke:#2f9e44,stroke-width:2px
  linkStyle 7 stroke:#2f9e44,stroke-width:2px
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
