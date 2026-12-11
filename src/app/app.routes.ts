import { Routes } from '@angular/router';
import { authGuard, guestGuard, superAdminGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    redirectTo: 'dashboard',
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/login/login.component').then(
        (m) => m.LoginComponent
      ),
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/dashboard/dashboard.component').then(
        (m) => m.DashboardComponent
      ),
  },
  {
    path: 'meetings',
    canActivate: [authGuard],
    loadChildren: () =>
      import('./features/meetings/meetings.routes').then(
        (m) => m.MEETINGS_ROUTES
      ),
  },
  {
    path: 'admin/approvals',
    canActivate: [superAdminGuard],
    loadComponent: () =>
      import('./features/admin/admin-approvals/admin-approvals.component').then(
        (m) => m.AdminApprovalsComponent
      ),
  },
  {
    path: '**',
    redirectTo: 'dashboard',
  },
];
