/**
 * NH-449 step A, AC-2: what the sign-in trigger sent to DynamoDB, per scenario of nh-449.spec.ts, on develop cfe6d2c BEFORE this card
 * (counted per table and operation). Step A may add log fields and nothing else: the same writes, and no read more than these.
 * Recorded by running the unchanged handler on the same stand-ins.
 */
export const GOLDEN = {
  "no_email": {
    "writes": {},
    "reads": {}
  },
  "no_member": {
    "writes": {},
    "reads": {
      "naleko-people-dev-tenants:Query": 2
    }
  },
  "member_error": {
    "writes": {},
    "reads": {
      "naleko-people-dev-tenants:Query": 2
    }
  },
  "two_rows": {
    "writes": {},
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1
    }
  },
  "no_employee_row": {
    "writes": {},
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "talent-flow-users:Query": 1
    }
  },
  "no_employee_row_b": {
    "writes": {},
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "talent-flow-users:Query": 1
    }
  },
  "no_employee_id": {
    "writes": {
      "employees:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1
    }
  },
  "unverified": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "mismatch_address": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "mismatch_id": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "conflict": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "no_person": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "already": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "status": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "signin_taken": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "naleko-people-dev-core-people:Query": 1,
      "talent-flow-users:Query": 1
    }
  },
  "time": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "talent-flow-users:Query": 1
    }
  },
  "changed": {
    "writes": {
      "naleko-people-dev-core-people:UpdateItem": 1,
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "naleko-people-dev-core-people:Query": 1,
      "talent-flow-users:Query": 1
    }
  },
  "error": {
    "writes": {
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "talent-flow-users:Query": 1
    }
  },
  "happy": {
    "writes": {
      "naleko-people-dev-core-people:UpdateItem": 1,
      "employees:UpdateItem": 1,
      "talent-flow-users:UpdateItem": 1
    },
    "reads": {
      "naleko-people-dev-tenants:Query": 2,
      "employees:Query": 1,
      "naleko-people-dev-core-people:GetItem": 1,
      "naleko-people-dev-core-people:Query": 1,
      "talent-flow-users:Query": 1
    }
  }
} as const;
