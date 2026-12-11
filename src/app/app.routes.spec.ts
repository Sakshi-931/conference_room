import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';

describe('Application Routing & Guards', () => {
  let router: Router;
  let location: Location;
  let authMock: {
    initialize: ReturnType<typeof vi.fn>;
    isAuthenticated: ReturnType<typeof signal<boolean>>;
    isSuperAdmin: ReturnType<typeof signal<boolean>>;
  };

  beforeEach(async () => {
    authMock = {
      initialize: vi.fn().mockResolvedValue(undefined),
      isAuthenticated: signal(true),
      isSuperAdmin: signal(false),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: AuthService, useValue: authMock },
      ],
    });

    router = TestBed.inject(Router);
    location = TestBed.inject(Location);
    router.initialNavigation();
  });

  it('should redirect "" to "/dashboard" when authenticated', async () => {
    await router.navigate(['']);
    expect(location.path()).toBe('/dashboard');
  });

  it('should redirect unauthenticated user to "/login" with returnUrl', async () => {
    authMock.isAuthenticated.set(false);
    await router.navigate(['/dashboard']);
    expect(location.path()).toContain('/login');
  });

  it('should navigate to "/meetings" when authenticated', async () => {
    await router.navigate(['/meetings']);
    expect(location.path()).toBe('/meetings');
  });

  it('should navigate to "/meetings/new" when authenticated', async () => {
    await router.navigate(['/meetings/new']);
    expect(location.path()).toBe('/meetings/new');
  });

  it('should navigate to "/meetings/m-123"', async () => {
    await router.navigate(['/meetings/m-123']);
    expect(location.path()).toBe('/meetings/m-123');
  });

  it('should block regular employee from "/admin/approvals"', async () => {
    authMock.isSuperAdmin.set(false);
    await router.navigate(['/admin/approvals']);
    expect(location.path()).toBe('/dashboard');
  });

  it('should allow SUPER_ADMIN to access "/admin/approvals"', async () => {
    authMock.isSuperAdmin.set(true);
    await router.navigate(['/admin/approvals']);
    expect(location.path()).toBe('/admin/approvals');
  });

  it('should redirect unknown wildcard route to "/dashboard"', async () => {
    await router.navigate(['/unknown-path']);
    expect(location.path()).toBe('/dashboard');
  });
});
