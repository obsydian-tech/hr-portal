import { NgComponentOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal, type Type } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { ROLE, rolesOf } from '../../core/roles';

/** The first frame that fits the person: HR, employee, manager, Administrator. */
@Component({ selector: 'app-help-desk-shell', imports: [NgComponentOutlet], changeDetection: ChangeDetectionStrategy.OnPush, template: `<ng-container *ngComponentOutlet="frame()" />` })
export class HelpDeskShell {
  protected readonly frame = signal<Type<unknown> | null>(null);
  constructor() {
    const { roles } = rolesOf(inject(AuthService).user()?.groups);
    const load: Promise<Type<unknown>> = roles.includes(ROLE.hrStaff) ? import('../hr/hr-shell').then((m) => m.HrShell)
      : roles.includes(ROLE.employee) ? import('../start/employee-shell').then((m) => m.EmployeeShell)
        : roles.includes(ROLE.manager) ? import('../recruitment/manager-shell').then((m) => m.ManagerShell)
          : import('../admin/admin-shell').then((m) => m.AdminShell);
    void load.then((c) => this.frame.set(c));
  }
}
