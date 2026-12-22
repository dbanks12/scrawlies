**Oxide: an indexer's tables (illustrative)**

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  watcher["Chain watcher"]
  projector["Projector"]
  notifier["Notifier"]
  subgraph db["Indexer DB"]
    direction LR
    subgraph queues["Queues"]
      direction LR
      inbox["inbox<br/>deposit.seen<br/>withdraw.req<br/>escrow.moved<br/>block.final<br/>reorg<br/>…"]
      outbox["outbox<br/>deposit.done<br/>withdraw.done<br/>…"]
    end
    subgraph core["Core tables"]
      direction LR
      accounts["accounts<br/>id PK<br/>owner UQ<br/>escrow_id FK"]
      deposits["deposits<br/>id PK<br/>account_id FK<br/>escrow_id FK<br/>replaces_id FK<br/>amount<br/>+3 more"]
      withdrawals["withdrawals<br/>id PK<br/>account_id FK<br/>deposit_id FK<br/>escrow_id FK"]
    end
    escrows["escrows<br/>id PK<br/>portal<br/>parent_id FK"]
    blocks["chain_blocks<br/>owned by the sync diagram"]
    audit["audit_log<br/>9 columns: who, what, when"]
  end
  deposits --> accounts
  withdrawals --> accounts
  withdrawals -.->|"one of"| deposits
  deposits -.-> deposits
  accounts --> escrows
  deposits --> escrows
  withdrawals --> escrows
  escrows -.-> escrows
  watcher -->|"rows"| inbox
  inbox -->|"claims"| projector
  projector -->|"writes"| core
  outbox -->|"claims"| notifier
  core -->|"events"| outbox
  queues ~~~ audit
  outbox ~~~ inbox
  style watcher fill:#ffffff,stroke:#1e1e1e
  style projector fill:#ffffff,stroke:#1e1e1e
  style notifier fill:#ffffff,stroke:#1e1e1e
  style inbox fill:#ffffff,stroke:#1e1e1e
  style outbox fill:#ffffff,stroke:#1e1e1e
  style queues fill:#e7f5ff,stroke:#1971c2,stroke-dasharray:5 5
  style accounts fill:#ffffff,stroke:#e8590c
  style deposits fill:#ffffff,stroke:#e8590c
  style withdrawals fill:#ffffff,stroke:#1e1e1e
  style core fill:#fff9db,stroke:#f08c00
  style escrows fill:#ffffff,stroke:#1e1e1e
  style blocks fill:#ffffff,stroke:#1e1e1e,stroke-dasharray:5 5
  style audit fill:#ffffff,stroke:#1e1e1e
  style db fill:#f8f9fa,stroke:#868e96,stroke-dasharray:5 5
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
