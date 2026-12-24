// Generated from api/openapi.json by npm run contract.
export type AccessWire = {
  owner: string
  vault: string
  epoch: number
  version: number
  salt: string
  master: string
  auth: string
  publicKey: string
}
export type DeviceWire = { id: string; kind: 'web' | 'apple'; created: number; until: number }
export type SealedWire = { enc: string; ct: string }
export type ErrorWire = { error: string }
export type SnapshotWire = {
  owner: string
  vault: string
  epoch: number
  version: number
  salt: string
  master: string
  auth: string
  publicKey: string
  box: string
}
export interface Operations {
  'signup/send': { input: { email: string }; output: { handle: string; testCode?: string } }
  'signup/verify': {
    input: { email: string; handle: string; code: string }
    output: { route: string; owner?: string; grant?: string; existing?: boolean }
  }
  'signup/complete': {
    input: {
      email: string
      snapshot: string
      salt: string
      verifier: string
      signature: string
      grant: string
    }
    output: {
      snapshot: SnapshotWire
      session: string
      revoke: string
      until: number
      csrf: string
      token?: string
    }
  }
  'login/start': {
    input: { email: string }
    output: { owner: string; kdf: string; salt: string; B: string; handle: string; route: string }
  }
  'login/finish': {
    input: { handle: string; A: string; M1: string; route: string }
    output: {
      snapshot: SnapshotWire
      session: string
      revoke: string
      until: number
      csrf: string
      token?: string
      M2: string
    }
  }
  'login/link/request': { input: { email: string }; output: { testLink?: string } }
  'login/link/redeem': { input: { route: string; key: string }; output: { email: string } }
  session: {
    input: Record<string, never>
    output: {
      version: number
      epoch: number
      until: number
      freshUntil: number
      recovery: boolean
      prepared: boolean
    }
  }
  security: {
    input: Record<string, never>
    output: {
      version: number
      epoch: number
      until: number
      freshUntil: number
      recovery: boolean
      prepared: boolean
    }
  }
  sessions: { input: Record<string, never>; output: { sessions: Array<DeviceWire> } }
  'security/reauth/start': {
    input: Record<string, never>
    output: { owner: string; kdf: string; salt: string; B: string; handle: string }
  }
  'security/reauth/finish': {
    input: { handle: string; A: string; M1: string }
    output: { M2: string; revision: number; version: number; epoch: number; until: number }
  }
  'session/seal': { input: { next: string }; output: { share: string; until: number; epoch: number } }
  'session/resume': {
    input: { handle: string; next: string }
    output: { share: string; until: number; epoch: number; previous: string }
  }
  'session/forget': { input: Record<string, never>; output: Record<string, never> }
  'sessions/revoke': { input: { id: string }; output: Record<string, never> }
  logout: { input: Record<string, never>; output: Record<string, never> }
  'logout/pending': {
    input: { route: string; session: string; revoke: string }
    output: Record<string, never>
  }
  'vault/read': {
    input: Record<string, never>
    output: { snapshot: SnapshotWire; email: string; epoch: number; version: number; digest: string } & {
      revoke?: string
    }
  }
  'vault/write': {
    input: { operation: string; signature: string; snapshot: string }
    output: { epoch: number; version: number; digest: string }
  }
  'vault/access': {
    input: Record<string, never>
    output: { access: AccessWire; epoch: number; version: number; digest: string }
  }
  'security/password/reserve': {
    input: {
      operation: string
      cap: string
      responseKey: string
      epoch: string
      revision: string
      version: string
    }
    output: { nonce: string }
  }
  'security/password': {
    input: {
      snapshot: string
      salt: string
      verifier: string
      signature: string
      operation: string
      nonce: string
      revision: string
      replacement: string
      responseKey: string
      capability: string
    }
    output: { sealed: SealedWire }
  }
  'security/recovery-challenge': {
    input: { intent: 'prepare' | 'activate'; version: string }
    output: { nonce: string; revision: number }
  }
  'recovery/prepare': {
    input: { version: string; revision: string; slot: string; nonce: string; signature: string }
    output: Record<string, never>
  }
  'recovery/activate': {
    input: {
      version: string
      revision: string
      slot: string
      nonce: string
      signature: string
      proof: string
    }
    output: Record<string, never>
  }
  'recovery/start': { input: { slot: string; route: string }; output: { nonce: string } }
  'recovery/prove': {
    input: {
      slot: string
      generation: string
      nonce: string
      operation: string
      cap: string
      responseKey: string
      proof: string
      route: string
    }
    output: { revision: number; snapshot: SnapshotWire; wrapped: string; email: string }
  }
  'recovery/commit': {
    input: {
      snapshot: string
      salt: string
      verifier: string
      signature: string
      operation: string
      nonce: string
      revision: string
      replacement: string
      responseKey: string
      proof: string
      slot: string
      route: string
      capability: string
    }
    output: { sealed: SealedWire }
  }
  'security/password/status': {
    input: { operation: string; route: string; capability: string }
    output: { status: 'committed' | 'pending' | 'canceled' | 'expired' }
  }
  'recovery/status': {
    input: { operation: string; route: string; capability: string }
    output: { status: 'committed' | 'pending' | 'canceled' | 'expired' }
  }
  'security/password/cancel': {
    input: { operation: string; route: string; capability: string }
    output: { status: 'committed' | 'pending' | 'canceled' | 'expired' }
  }
  'recovery/cancel': {
    input: { operation: string; route: string; capability: string }
    output: { status: 'committed' | 'pending' | 'canceled' | 'expired' }
  }
}
export type Action = keyof Operations
export const routes = {
  'signup/send': {
    name: 'sendVerification',
    path: '/v1/signup/send',
    method: 'POST',
    headers: {},
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: { email: { type: 'string', minLength: 1, maxLength: 320 } },
      required: ['email'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        testCode: { type: 'string', minLength: 6, maxLength: 6 },
      },
      required: ['handle'],
      additionalProperties: false,
    },
  },
  'signup/verify': {
    name: 'verifyEmail',
    path: '/v1/signup/verify',
    method: 'POST',
    headers: {},
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        email: { type: 'string', minLength: 1, maxLength: 320 },
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        code: { type: 'string', minLength: 6, maxLength: 6 },
      },
      required: ['email', 'handle', 'code'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        route: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        owner: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        grant: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        existing: { type: 'boolean' },
      },
      required: ['route'],
      additionalProperties: false,
    },
  },
  'signup/complete': {
    name: 'createAccount',
    path: '/v1/signup/complete',
    method: 'POST',
    headers: { grant: 'X-Phooey-Grant' },
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        email: { type: 'string', minLength: 1, maxLength: 320 },
        snapshot: { type: 'string', minLength: 1, maxLength: 2004000 },
        salt: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        verifier: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
      },
      required: ['email', 'snapshot', 'salt', 'verifier', 'signature'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        snapshot: { $ref: '#/components/schemas/Snapshot' },
        session: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        revoke: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        csrf: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        token: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['snapshot', 'session', 'revoke', 'until', 'csrf'],
      additionalProperties: false,
    },
  },
  'login/start': {
    name: 'startLogin',
    path: '/v1/login/password/start',
    method: 'POST',
    headers: {},
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: { email: { type: 'string', minLength: 1, maxLength: 320 } },
      required: ['email'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        kdf: { type: 'string', minLength: 24, maxLength: 24 },
        salt: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        B: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        route: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['owner', 'kdf', 'salt', 'B', 'handle', 'route'],
      additionalProperties: false,
    },
  },
  'login/finish': {
    name: 'finishLogin',
    path: '/v1/login/password/finish',
    method: 'POST',
    headers: { route: 'X-Phooey-Route' },
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        A: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        M1: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
      },
      required: ['handle', 'A', 'M1'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        snapshot: { $ref: '#/components/schemas/Snapshot' },
        session: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        revoke: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        csrf: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        token: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        M2: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
      },
      required: ['snapshot', 'session', 'revoke', 'until', 'csrf', 'M2'],
      additionalProperties: false,
    },
  },
  'login/link/request': {
    name: 'sendLink',
    path: '/v1/login/link/request',
    method: 'POST',
    headers: {},
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: { email: { type: 'string', minLength: 1, maxLength: 320 } },
      required: ['email'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { testLink: { type: 'string', minLength: 1, maxLength: 4096 } },
      required: [],
      additionalProperties: false,
    },
  },
  'login/link/redeem': {
    name: 'selectAccount',
    path: '/v1/login/link/redeem',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', key: 'X-Phooey-Link' },
    secured: false,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: { email: { type: 'string', minLength: 1, maxLength: 320 } },
      required: ['email'],
      additionalProperties: false,
    },
  },
  session: {
    name: 'session',
    path: '/v1/session',
    method: 'GET',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        freshUntil: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        recovery: { type: 'boolean' },
        prepared: { type: 'boolean' },
      },
      required: ['version', 'epoch', 'until', 'freshUntil', 'recovery', 'prepared'],
      additionalProperties: false,
    },
  },
  security: {
    name: 'security',
    path: '/v1/security',
    method: 'GET',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        freshUntil: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        recovery: { type: 'boolean' },
        prepared: { type: 'boolean' },
      },
      required: ['version', 'epoch', 'until', 'freshUntil', 'recovery', 'prepared'],
      additionalProperties: false,
    },
  },
  sessions: {
    name: 'sessions',
    path: '/v1/sessions',
    method: 'GET',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        sessions: { type: 'array', items: { $ref: '#/components/schemas/Device' }, maxItems: 10 },
      },
      required: ['sessions'],
      additionalProperties: false,
    },
  },
  'security/reauth/start': {
    name: 'startReauthentication',
    path: '/v1/session/reauth/start',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        owner: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        kdf: { type: 'string', minLength: 24, maxLength: 24 },
        salt: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        B: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['owner', 'kdf', 'salt', 'B', 'handle'],
      additionalProperties: false,
    },
  },
  'security/reauth/finish': {
    name: 'reauthenticate',
    path: '/v1/session/reauth',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        A: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        M1: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
      },
      required: ['handle', 'A', 'M1'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        M2: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        revision: { type: 'integer', minimum: 0, maximum: 9007199254740991 },
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      },
      required: ['M2', 'revision', 'version', 'epoch', 'until'],
      additionalProperties: false,
    },
  },
  'session/seal': {
    name: 'sealTab',
    path: '/v1/session/seal',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: { next: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' } },
      required: ['next'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        share: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      },
      required: ['share', 'until', 'epoch'],
      additionalProperties: false,
    },
  },
  'session/resume': {
    name: 'resumeTab',
    path: '/v1/session/resume',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        handle: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        next: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['handle', 'next'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        share: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        previous: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['share', 'until', 'epoch', 'previous'],
      additionalProperties: false,
    },
  },
  'session/forget': {
    name: 'forgetTab',
    path: '/v1/session/forget',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  'sessions/revoke': {
    name: 'revokeSession',
    path: '/v1/sessions/revoke',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: { id: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' } },
      required: ['id'],
      additionalProperties: false,
    },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  logout: {
    name: 'signOut',
    path: '/v1/logout',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  'logout/pending': {
    name: 'finishSignOut',
    path: '/v1/logout/pending',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session', revoke: 'X-Phooey-Revoke' },
    secured: false,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  'vault/read': {
    name: 'readVault',
    path: '/v1/vault',
    method: 'GET',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        snapshot: { $ref: '#/components/schemas/Snapshot' },
        email: { type: 'string', minLength: 1, maxLength: 320 },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        digest: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['snapshot', 'email', 'epoch', 'version', 'digest'],
      additionalProperties: false,
    },
  },
  'vault/write': {
    name: 'writeVault',
    path: '/v1/vault',
    method: 'PUT',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
        snapshot: { type: 'string', minLength: 1, maxLength: 2004000 },
      },
      required: ['operation', 'signature', 'snapshot'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        digest: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['epoch', 'version', 'digest'],
      additionalProperties: false,
    },
  },
  'vault/access': {
    name: 'readAccess',
    path: '/v1/vault/access',
    method: 'GET',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: { type: 'object', properties: {}, required: [], additionalProperties: false },
    reply: {
      type: 'object',
      properties: {
        access: { $ref: '#/components/schemas/Access' },
        epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
        digest: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      },
      required: ['access', 'epoch', 'version', 'digest'],
      additionalProperties: false,
    },
  },
  'security/password/reserve': {
    name: 'reservePassword',
    path: '/v1/security/password/reserve',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        cap: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        responseKey: { type: 'string', minLength: 88, maxLength: 88 },
        epoch: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        revision: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        version: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
      },
      required: ['operation', 'cap', 'responseKey', 'epoch', 'revision', 'version'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' } },
      required: ['nonce'],
      additionalProperties: false,
    },
  },
  'security/password': {
    name: 'changePassword',
    path: '/v1/security/password',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session', capability: 'X-Phooey-Capability' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        snapshot: { type: 'string', minLength: 1, maxLength: 2004000 },
        salt: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        verifier: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        revision: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        replacement: { type: 'string', minLength: 88, maxLength: 88 },
        responseKey: { type: 'string', minLength: 88, maxLength: 88 },
      },
      required: [
        'snapshot',
        'salt',
        'verifier',
        'signature',
        'operation',
        'nonce',
        'revision',
        'replacement',
        'responseKey',
      ],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { sealed: { $ref: '#/components/schemas/Sealed' } },
      required: ['sealed'],
      additionalProperties: false,
    },
  },
  'security/recovery-challenge': {
    name: 'authorizeRecovery',
    path: '/v1/security/recovery-challenge',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        intent: { type: 'string', enum: ['prepare', 'activate'] },
        version: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
      },
      required: ['intent', 'version'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        revision: { type: 'integer', minimum: 0, maximum: 9007199254740991 },
      },
      required: ['nonce', 'revision'],
      additionalProperties: false,
    },
  },
  'recovery/prepare': {
    name: 'prepareRecovery',
    path: '/v1/recovery/prepare',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        version: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        revision: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        slot: { type: 'string', minLength: 1, maxLength: 4096 },
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
      },
      required: ['version', 'revision', 'slot', 'nonce', 'signature'],
      additionalProperties: false,
    },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  'recovery/activate': {
    name: 'activateRecovery',
    path: '/v1/recovery/activate',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', session: 'X-Phooey-Session' },
    secured: true,
    kind: '',
    request: {
      type: 'object',
      properties: {
        version: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        revision: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        slot: { type: 'string', minLength: 1, maxLength: 4096 },
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
        proof: { type: 'string', minLength: 88, maxLength: 88 },
      },
      required: ['version', 'revision', 'slot', 'nonce', 'signature', 'proof'],
      additionalProperties: false,
    },
    reply: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
  'recovery/start': {
    name: 'startRecovery',
    path: '/v1/recovery/start',
    method: 'POST',
    headers: { route: 'X-Phooey-Route' },
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        slot: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: ['slot'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' } },
      required: ['nonce'],
      additionalProperties: false,
    },
  },
  'recovery/prove': {
    name: 'proveRecovery',
    path: '/v1/recovery/prove',
    method: 'POST',
    headers: { route: 'X-Phooey-Route' },
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        slot: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        generation: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        cap: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        responseKey: { type: 'string', minLength: 88, maxLength: 88 },
        proof: { type: 'string', minLength: 88, maxLength: 88 },
      },
      required: ['slot', 'generation', 'nonce', 'operation', 'cap', 'responseKey', 'proof'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: {
        revision: { type: 'integer', minimum: 0, maximum: 9007199254740991 },
        snapshot: { $ref: '#/components/schemas/Snapshot' },
        wrapped: {
          type: 'string',
          minLength: 96,
          maxLength: 202,
          pattern: '^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$',
        },
        email: { type: 'string', minLength: 1, maxLength: 320 },
      },
      required: ['revision', 'snapshot', 'wrapped', 'email'],
      additionalProperties: false,
    },
  },
  'recovery/commit': {
    name: 'commitRecovery',
    path: '/v1/recovery/commit',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', capability: 'X-Phooey-Capability' },
    secured: false,
    kind: '',
    request: {
      type: 'object',
      properties: {
        snapshot: { type: 'string', minLength: 1, maxLength: 2004000 },
        salt: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        verifier: { type: 'string', minLength: 1, maxLength: 512, pattern: '^[a-f0-9]+$' },
        signature: { type: 'string', minLength: 88, maxLength: 88 },
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
        nonce: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
        revision: { type: 'string', minLength: 1, maxLength: 16, pattern: '^[0-9]+$' },
        replacement: { type: 'string', minLength: 88, maxLength: 88 },
        responseKey: { type: 'string', minLength: 88, maxLength: 88 },
        proof: { type: 'string', minLength: 88, maxLength: 88 },
        slot: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: [
        'snapshot',
        'salt',
        'verifier',
        'signature',
        'operation',
        'nonce',
        'revision',
        'replacement',
        'responseKey',
        'proof',
        'slot',
      ],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { sealed: { $ref: '#/components/schemas/Sealed' } },
      required: ['sealed'],
      additionalProperties: false,
    },
  },
  'security/password/status': {
    name: 'passwordStatusOperation',
    path: '/v1/operations/status',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', capability: 'X-Phooey-Capability' },
    secured: false,
    kind: 'password',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: ['operation'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['committed', 'pending', 'canceled', 'expired'] } },
      required: ['status'],
      additionalProperties: false,
    },
  },
  'recovery/status': {
    name: 'recoveryStatusOperation',
    path: '/v1/operations/status',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', capability: 'X-Phooey-Capability' },
    secured: false,
    kind: 'recovery',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: ['operation'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['committed', 'pending', 'canceled', 'expired'] } },
      required: ['status'],
      additionalProperties: false,
    },
  },
  'security/password/cancel': {
    name: 'passwordCancelOperation',
    path: '/v1/operations/cancel',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', capability: 'X-Phooey-Capability' },
    secured: false,
    kind: 'password',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: ['operation'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['committed', 'pending', 'canceled', 'expired'] } },
      required: ['status'],
      additionalProperties: false,
    },
  },
  'recovery/cancel': {
    name: 'recoveryCancelOperation',
    path: '/v1/operations/cancel',
    method: 'POST',
    headers: { route: 'X-Phooey-Route', capability: 'X-Phooey-Capability' },
    secured: false,
    kind: 'recovery',
    request: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          minLength: 36,
          maxLength: 36,
          pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
        },
      },
      required: ['operation'],
      additionalProperties: false,
    },
    reply: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['committed', 'pending', 'canceled', 'expired'] } },
      required: ['status'],
      additionalProperties: false,
    },
  },
} as const
export const components = {
  Access: {
    type: 'object',
    properties: {
      owner: {
        type: 'string',
        minLength: 36,
        maxLength: 36,
        pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
      },
      vault: {
        type: 'string',
        minLength: 36,
        maxLength: 36,
        pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
      },
      epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      salt: { type: 'string', minLength: 24, maxLength: 24 },
      master: {
        type: 'string',
        minLength: 96,
        maxLength: 202,
        pattern: '^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$',
      },
      auth: {
        type: 'string',
        minLength: 96,
        maxLength: 405,
        pattern:
          '^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048][.]k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$',
      },
      publicKey: { type: 'string', minLength: 44, maxLength: 44 },
    },
    required: ['owner', 'vault', 'epoch', 'version', 'salt', 'master', 'auth', 'publicKey'],
    additionalProperties: false,
  },
  Device: {
    type: 'object',
    properties: {
      id: { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' },
      kind: { type: 'string', enum: ['web', 'apple'] },
      created: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      until: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
    },
    required: ['id', 'kind', 'created', 'until'],
    additionalProperties: false,
  },
  Sealed: {
    type: 'object',
    properties: {
      enc: { type: 'string', minLength: 88, maxLength: 88 },
      ct: { type: 'string', minLength: 1, maxLength: 4096 },
    },
    required: ['enc', 'ct'],
    additionalProperties: false,
  },
  Error: {
    type: 'object',
    properties: { error: { type: 'string', minLength: 1, maxLength: 180 } },
    required: ['error'],
    additionalProperties: false,
  },
  Snapshot: {
    type: 'object',
    properties: {
      owner: {
        type: 'string',
        minLength: 36,
        maxLength: 36,
        pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
      },
      vault: {
        type: 'string',
        minLength: 36,
        maxLength: 36,
        pattern: '^[0-9A-Fa-f]{8}(-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$',
      },
      epoch: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      version: { type: 'integer', minimum: 1, maximum: 9007199254740991 },
      salt: { type: 'string', minLength: 24, maxLength: 24 },
      master: {
        type: 'string',
        minLength: 96,
        maxLength: 202,
        pattern: '^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$',
      },
      auth: {
        type: 'string',
        minLength: 96,
        maxLength: 405,
        pattern:
          '^(?:[A-Za-z0-9+/]{96}|k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048][.]k1[.][A-Za-z0-9_-]{198}[AEIMQUYcgkosw048])$',
      },
      publicKey: { type: 'string', minLength: 44, maxLength: 44 },
      box: { type: 'string', minLength: 56, maxLength: 2000000 },
    },
    required: ['owner', 'vault', 'epoch', 'version', 'salt', 'master', 'auth', 'publicKey', 'box'],
    additionalProperties: false,
  },
} as const
