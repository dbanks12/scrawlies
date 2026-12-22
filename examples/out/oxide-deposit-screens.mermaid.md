**Oxide deposit, with the wallet screen at each step**

```mermaid
---
config:
  look: handDrawn
---
flowchart LR
  subgraph phone["Wallet"]
    direction LR
    form["Deposit form: 250 USDC from Ethereum"]
    bridging["Bridging: waiting for the L1-to-L2 message"]
    recorded["Recorded: deposit saved on the device"]
    signing["Signing: the enclave checks the message proof"]
    ready["Ready: 250 USDC in the private balance"]
  end
  form ~~~ bridging
  bridging ~~~ recorded
  recorded ~~~ signing
  signing ~~~ ready
  style form fill:#ffffff,stroke:#1e1e1e
  style bridging fill:#ffffff,stroke:#1e1e1e
  style recorded fill:#ffffff,stroke:#1e1e1e
  style signing fill:#ffffff,stroke:#1e1e1e
  style ready fill:#ffffff,stroke:#1e1e1e
  style phone fill:#f8f9fa,stroke:#868e96,stroke-dasharray:5 5
```

```mermaid
sequenceDiagram
  actor u as User
  participant p as OxidePortal<br/>Ethereum
  participant a as OxideToken<br/>Aztec
  participant e as Enclave<br/>AWS Nitro
  u->>p: deposit(recipientCommitment, amount)
  p->>a: L1-to-L2 message
  u->>u: store_deposit (local)
  u->>e: spend: message inclusion proof
  e-->>u: signatures for the new notes
  u->>a: tx: consume message, create notes
```

<sub>A more expressive version of this diagram was authored using [dbanks12/scrawlies](https://github.com/dbanks12/scrawlies).</sub>
