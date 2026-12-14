import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { signal } from '@angular/core';
import { LoginComponent } from './login.component';
import { AuthService } from '../../../core/services/auth.service';
import { MasterDataService } from '../../../core/services/master-data.service';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;
  let authMock: {
    signIn: ReturnType<typeof vi.fn>;
    signUp: ReturnType<typeof vi.fn>;
    sendPasswordResetEmail: ReturnType<typeof vi.fn>;
    updatePassword: ReturnType<typeof vi.fn>;
    isSuperAdmin: ReturnType<typeof signal<boolean>>;
    isRecoveryMode: ReturnType<typeof signal<boolean>>;
  };
  let router: Router;

  beforeEach(async () => {
    authMock = {
      signIn: vi.fn().mockResolvedValue({ success: true }),
      signUp: vi
        .fn()
        .mockResolvedValue({ success: true, needsEmailConfirmation: true }),
      sendPasswordResetEmail: vi.fn().mockResolvedValue({ success: true }),
      updatePassword: vi.fn().mockResolvedValue({ success: true }),
      isSuperAdmin: signal(false),
      isRecoveryMode: signal(false),
    };

    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: authMock },
        {
          provide: MasterDataService,
          useValue: {
            allowedEmailDomain: signal('techvgi.com'),
            timezone: signal('Asia/Kolkata'),
            load: vi.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create login component in sign-in mode', () => {
    expect(component).toBeTruthy();
    expect(component.isSignUp()).toBe(false);
  });

  it('should allow an empty sign-in attempt to reveal all validation errors', () => {
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    const submitButton = form.querySelector(
      'button[type="submit"]'
    ) as HTMLButtonElement;

    expect(submitButton.disabled).toBe(false);
    submitButton.click();
    fixture.detectChanges();

    expect(form.querySelector('#email')?.getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(form.querySelector('#password')?.getAttribute('aria-invalid')).toBe(
      'true'
    );
    expect(form.textContent).toContain('Work email is required.');
    expect(form.textContent).toContain('Password is required.');
  });

  it('should place the forgot-password button before Sign In and open recovery mode', () => {
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    const forgotButton = form.querySelector(
      '.forgot-link-btn'
    ) as HTMLButtonElement;
    const submitButton = form.querySelector(
      'button[type="submit"]'
    ) as HTMLButtonElement;
    const buttons = Array.from(form.querySelectorAll('button'));

    expect(buttons.indexOf(forgotButton)).toBe(buttons.indexOf(submitButton) - 1);
    forgotButton.click();
    fixture.detectChanges();

    expect(component.isForgot()).toBe(true);
  });

  it('should toggle between Sign In and Employee Sign Up modes and enforce fullName validator', () => {
    component.switchMode('signup');
    expect(component.isSignUp()).toBe(true);
    expect(component.form.get('fullName')?.hasError('required')).toBe(true);

    component.switchMode('signin');
    expect(component.isSignUp()).toBe(false);
    expect(component.form.get('fullName')?.hasError('required')).toBe(false);
  });

  it('should sign in and navigate to /dashboard for employee', async () => {
    component.form.setValue({
      fullName: '',
      email: 'emp@techvgi.com',
      password: 'password123',
    });

    await component.onSubmit();

    expect(authMock.signIn).toHaveBeenCalledWith(
      'emp@techvgi.com',
      'password123'
    );
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
  });

  it('should ignore duplicate submissions while sign in is pending', async () => {
    let resolveSignIn!: (result: { success: boolean; error?: string }) => void;
    authMock.signIn.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSignIn = resolve;
        })
    );
    component.form.setValue({
      fullName: '',
      email: 'emp@techvgi.com',
      password: 'password123',
    });

    const firstSubmission = component.onSubmit();
    const duplicateSubmission = component.onSubmit();
    expect(authMock.signIn).toHaveBeenCalledTimes(1);

    resolveSignIn({ success: false, error: 'Invalid email or password.' });
    await Promise.all([firstSubmission, duplicateSubmission]);
  });

  it('should navigate to /admin/approvals when signed in as SUPER_ADMIN', async () => {
    authMock.isSuperAdmin.set(true);
    component.form.setValue({
      fullName: '',
      email: 'admin@techvgi.com',
      password: 'password123',
    });

    await component.onSubmit();
    expect(router.navigate).toHaveBeenCalledWith(['/admin/approvals']);
  });

  it('should display confirmation message after employee registration', async () => {
    component.switchMode('signup');
    component.form.setValue({
      fullName: 'Sakshi Sharma',
      email: 'sakshi@techvgi.com',
      password: 'password123',
    });

    await component.onSubmit();

    expect(authMock.signUp).toHaveBeenCalledWith(
      'Sakshi Sharma',
      'sakshi@techvgi.com',
      'password123'
    );
    expect(component.infoMessage()).toContain('confirm your address');
  });

  it('should send password recovery email in forgot mode', async () => {
    component.switchMode('forgot');
    expect(component.isForgot()).toBe(true);

    component.form.patchValue({ email: 'viraj@techvgi.com' });
    await component.onSubmit();

    expect(authMock.sendPasswordResetEmail).toHaveBeenCalledWith(
      'viraj@techvgi.com'
    );
    expect(component.infoMessage()).toContain('If an account exists');
    expect(component.mode()).toBe('signin');
  });

  it('should update password when in recovery reset mode', async () => {
    component.switchMode('reset');
    expect(component.isReset()).toBe(true);

    component.form.patchValue({ password: 'newSecurePassword1' });
    await component.onSubmit();

    expect(authMock.updatePassword).toHaveBeenCalledWith('newSecurePassword1');
    expect(component.infoMessage()).toContain('updated successfully');
    expect(component.mode()).toBe('signin');
  });

  it('should reject non-techvgi email domains and whitespace-only signup full names', () => {
    component.form.patchValue({
      email: 'user@gmail.com',
      password: 'password123',
    });
    expect(component.form.get('email')?.hasError('allowedEmailDomain')).toBe(true);
    expect(component.form.invalid).toBe(true);

    component.switchMode('signup');
    component.form.patchValue({
      fullName: '   ',
      email: 'user@techvgi.com',
      password: 'password123',
    });
    expect(component.form.get('fullName')?.hasError('trimmedMinLength')).toBe(true);
    expect(component.form.invalid).toBe(true);
  });

  it('should block protocol-relative open redirects in returnUrl', async () => {
    const navByUrlSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const route = (component as unknown as { route: { snapshot: { queryParamMap: { get: (k: string) => string | null } } } }).route;
    vi.spyOn(route.snapshot.queryParamMap, 'get').mockImplementation((k: string) =>
      k === 'returnUrl' ? '//evil.com' : null
    );

    component.form.setValue({
      fullName: '',
      email: 'emp@techvgi.com',
      password: 'password123',
    });

    await component.onSubmit();

    expect(navByUrlSpy).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/dashboard']);
  });

  it('should render decorative background image, details and registration note in left panel, and wire tab/error accessibility', () => {
    const compiled = fixture.nativeElement as HTMLElement;
    const bgContainer = compiled.querySelector('.auth-bg');
    const bgImg = compiled.querySelector('img.auth-bg-img') as HTMLImageElement | null;

    expect(bgContainer?.getAttribute('aria-hidden')).toBe('true');
    expect(bgImg).toBeTruthy();
    expect(bgImg?.getAttribute('src')).toBe('images/login-bg.jpg');
    expect(bgImg?.getAttribute('alt')).toBe('');
    expect(bgImg?.getAttribute('aria-hidden')).toBe('true');

    const hero = compiled.querySelector('.auth-hero');
    const card = compiled.querySelector('.auth-card');
    expect(hero).toBeTruthy();
    expect(hero?.querySelectorAll('.auth-hero-item').length).toBe(3);
    expect(hero?.querySelectorAll('a, button, input, select, textarea, [tabindex]').length).toBe(0);
    expect(hero?.querySelector('.auth-note')?.textContent).toContain(
      'New registrations default to Employee access.'
    );
    expect(card?.querySelector('.auth-note')).toBeNull();

    const signInTab = compiled.querySelectorAll('[role="tab"]')[0] as HTMLButtonElement;
    signInTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    fixture.detectChanges();
    expect(component.isSignUp()).toBe(true);

    (compiled.querySelector('button[type="submit"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(compiled.querySelector('#fullName')?.getAttribute('aria-describedby')).toBe('fullName-error');
    expect(compiled.querySelector('#email')?.getAttribute('aria-describedby')).toBe('email-error');
    expect(compiled.querySelector('#password')?.getAttribute('aria-describedby')).toBe('password-error');
  });
});
