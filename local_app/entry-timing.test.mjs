import assert from 'node:assert/strict';
import { entryEvidence, contractGate } from './entry-timing.mjs';
const sample = {
  "now": 1797347100000,
  "marketStatus": "OPEN",
  "connected": true,
  "tradeAt": "2026-12-15T15:05:00.000Z",
  "silver": {
    "valid": true,
    "price": 65.1,
    "timestamp": "2026-12-15T15:05:00.000Z"
  },
  "silverSamples": [
    {
      "time": 1797347040000,
      "price": 65
    }
  ],
  "bars": [
    {
      "minute": 29955782,
      "close": 59.98,
      "low": 59.9
    },
    {
      "minute": 29955783,
      "close": 60.08,
      "low": 59.95
    },
    {
      "minute": 29955784,
      "close": 60.13,
      "low": 60.05
    }
  ],
  "price": 60.14,
  "vwap": 60,
  "vwapReady": true,
  "atr": 1,
  "volumeScore": 7,
  "bull": 60.05,
  "bear": 59.5,
  "setupId": "vwapBounce"
};
const cases = [
  [
    "reclaim",
    {},
    "ENTER"
  ],
  [
    "chase",
    {
      "price": 60.5
    },
    "WAIT"
  ],
  [
    "missing momentum",
    {
      "silverSamples": []
    },
    "WAIT"
  ],
  [
    "closed",
    {
      "marketStatus": "CLOSED"
    },
    "WAIT"
  ],
  [
    "failed higher low",
    {
      "bars": [
        {
          "minute": 29955782,
          "close": 59.98,
          "low": 59.9
        },
        {
          "minute": 29955783,
          "close": 60.08,
          "low": 59.95
        },
        {
          "minute": 29955784,
          "close": 60.13,
          "low": 59.8
        }
      ]
    },
    "WAIT"
  ],
  [
    "momentum",
    {
      "setupId": "bullishCallMomentum"
    },
    "ENTER"
  ],
  [
    "stale silver",
    {
      "silver": {
        "valid": true,
        "price": 65.1,
        "timestamp": "2026-12-15T15:02:59.000Z"
      }
    },
    "WAIT"
  ],
  [
    "weak volume",
    {
      "volumeScore": 5
    },
    "WAIT"
  ]
];
for (const [name,over,want] of cases) assert.equal(entryEvidence({...sample,...over}).label,want,name);
const gate = {
  "now": 1797347100000,
  "quote": {
    "quoteAt": "2026-12-15T15:05:00.000Z",
    "bid": 1,
    "ask": 1.05
  },
  "recommended": {
    "meetsMinimumStandards": true,
    "contractScore": 90,
    "rr": 2
  },
  "timing": {
    "score": 80,
    "label": "ENTER",
    "reason": "VWAP reclaim and higher low with fresh silver confirmation.",
    "spotMove": 0.0015384615384614886
  },
  "action": "ENTER CALLS",
  "positionActive": false
};
const gcases = [
  [
    "clean",
    {},
    "BUY"
  ],
  [
    "strategy wait",
    {
      "action": "WAIT"
    },
    "WAIT"
  ],
  [
    "position",
    {
      "positionActive": true
    },
    "WAIT"
  ],
  [
    "stale",
    {
      "quote": {
        "quoteAt": "2026-12-15T15:04:00.000Z",
        "bid": 1,
        "ask": 1.05
      }
    },
    "WAIT"
  ],
  [
    "crossed",
    {
      "quote": {
        "quoteAt": "2026-12-15T15:05:00.000Z",
        "bid": 1,
        "ask": 0.99
      }
    },
    "WAIT"
  ],
  [
    "poor rr",
    {
      "recommended": {
        "meetsMinimumStandards": true,
        "contractScore": 90,
        "rr": 1
      }
    },
    "WAIT"
  ]
];
for (const [name,over,want] of gcases) assert.equal(contractGate({...gate,...over}).decision,want,name);
console.log('14 entry-timing checks passed');
