**Oxide deposit: from Ethereum to a spendable private note**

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
