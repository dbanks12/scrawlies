**Oxide flows of funds: the happy paths and the refunds after a freeze**

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  subgraph l1["L1"]
    direction LR
    depositor(["Depositor"])
    portal["Oxide Portal"]
    unprocessed("Unprocessed deposit refund<br/>Rollup froze before the L1-to-L2 message<br/>was included in a proven block")
  end
  subgraph l2["L2"]
    direction LR
    msg["L2 message"]
    subgraph claimed["Happy scenario: message claimed"]
      direction LR
      note1["Token Note 1"]
      note2["Token Note 2"]
      note3["Token Note 3"]
    end
    frozendep("Frozen deposit refund<br/>the user did not claim the message<br/>on L2 before the rollup froze")
    frozennotes("Frozen notes refund<br/>the user held notes on L2 but the rollup<br/>froze before they withdrew to L1")
    frozenwd("Frozen withdrawal refund<br/>the withdrawal message reached the Outbox<br/>within the epoch that froze")
  end
  depositor -->|"deposit"| portal
  portal -->|"L1-to-L2 message"| msg
  msg -->|"Token::claim(...)"| note1
  note1 -->|"Token::transfer(...)"| note2
  note1 --> note3
  portal -->|"unprocessed deposit refund"| portal
  msg -->|"frozen deposit refund"| portal
  note3 -->|"frozen notes refund"| portal
  note2 -->|"withdraw (happy path)"| portal
  note2 -->|"frozen withdrawal refund"| portal
  style depositor fill:#ffffff,stroke:#1e1e1e
  style portal fill:#ffec99,stroke:#f08c00
  style unprocessed stroke:#868e96,stroke-dasharray:5 5
  style l1 fill:#f8f9fa,stroke:#868e96,stroke-dasharray:5 5
  style msg fill:#a5d8ff,stroke:#1971c2
  style note1 fill:#a5d8ff,stroke:#1971c2
  style note2 fill:#a5d8ff,stroke:#1971c2
  style note3 fill:#a5d8ff,stroke:#1971c2
  style claimed fill:none,stroke:#868e96,stroke-dasharray:5 5
  style frozendep stroke:#868e96,stroke-dasharray:5 5
  style frozennotes stroke:#868e96,stroke-dasharray:5 5
  style frozenwd stroke:#868e96,stroke-dasharray:5 5
  style l2 fill:#e7f5ff,stroke:#1971c2,stroke-dasharray:5 5
  linkStyle 0 stroke:#2f9e44,stroke-width:2px
  linkStyle 1 stroke:#2f9e44,stroke-width:2px
  linkStyle 2 stroke:#2f9e44,stroke-width:2px
  linkStyle 3 stroke:#2f9e44,stroke-width:2px
  linkStyle 4 stroke:#2f9e44,stroke-width:2px
  linkStyle 5 stroke:#e03131
  linkStyle 6 stroke:#e03131
  linkStyle 7 stroke:#e03131
  linkStyle 8 stroke:#2f9e44,stroke-width:2px
  linkStyle 9 stroke:#e03131
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
