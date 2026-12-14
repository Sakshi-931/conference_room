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
    title: 'Sign In',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/auth/login/login.component').then(
        (m) => m.LoginComponent
      ),
  },
  {
    path: 'dashboard',
    title: 'Dashboard',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./features/dashboard/dashboard.component').then(
        (m) => m.DashboardComponent
      ),
  },
  {
    path: 'meetings',
    title: 'Meetings',
    canActivate: [authGuard],
    loadChildren: () =>
      import('./features/meetings/meetings.routes').then(
        (m) => m.MEETINGS_ROUTES
      ),
  },
  {
    path: 'admin/approvals',
    title: 'Super Admin Queue',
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
