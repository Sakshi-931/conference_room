import { TestBed } from '@angular/core/testing';
import { AuthService, computeUserInitials } from './auth.service';
import { SupabaseService } from './supabase.service';

describe('AuthService', () => {
  let service: AuthService;
  let maybeSingleMock: ReturnType<typeof vi.fn>;
  let rpcMock: ReturnType<typeof vi.fn>;
  let authApiMock: {
    getSession: ReturnType<typeof vi.fn>;
    onAuthStateChange: ReturnType<typeof vi.fn>;
    signInWithPassword: ReturnType<typeof vi.fn>;
    signUp: ReturnType<typeof vi.fn>;
    resetPasswordForEmail: ReturnType<typeof vi.fn>;
    updateUser: ReturnType<typeof vi.fn>;
    signOut: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    maybeSingleMock = vi.fn().mockResolvedValue({
      data: {
        id: 'u-1',
        full_name: 'Admin User',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });

    authApiMock = {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
      updateUser: vi.fn().mockResolvedValue({ data: { user: {} }, error: null }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    };
    rpcMock = vi.fn().mockResolvedValue({ data: true, error: null });

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        {
          provide: SupabaseService,
          useValue: {
            client: {
              auth: authApiMock,
              rpc: rpcMock,
              from: vi.fn().mockReturnValue({
                select: vi.fn().mockReturnValue({
                  eq: vi.fn().mockReturnValue({
                    maybeSingle: maybeSingleMock,
                  }),
                }),
              }),
            },
          },
        },
      ],
    });

    service = TestBed.inject(AuthService);
  });

  it('should deduplicate concurrent loadProfile requests for the same user', async () => {
    service.currentUser.set({ id: 'u-1', email: 'admin@techvgi.com' } as any);

    const [p1, p2] = await Promise.all([
      service.loadProfile('u-1'),
      service.loadProfile('u-1'),
    ]);

    expect(maybeSingleMock).toHaveBeenCalledTimes(1);
    expect(p1?.role).toBe('SUPER_ADMIN');
    expect(p2?.role).toBe('SUPER_ADMIN');
    expect(service.isSuperAdmin()).toBe(true);
  });

  it('should mark the active user profile loaded only after the profile request settles', async () => {
    service.currentUser.set({ id: 'u-1', email: 'admin@techvgi.com' } as any);

    let resolveProfile!: (value: {
      data: {
        id: string;
        full_name: string;
        email: string;
        role: 'SUPER_ADMIN';
        created_at: string;
      };
      error: null;
    }) => void;
    maybeSingleMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProfile = resolve;
      })
    );

    const profileRequest = service.loadProfile('u-1');
    expect(service.userProfileLoaded()).toBe(false);

    resolveProfile({
      data: {
        id: 'u-1',
        full_name: 'Admin User',
        email: 'admin@techvgi.com',
        role: 'SUPER_ADMIN',
        created_at: '2026-12-05T00:00:00Z',
      },
      error: null,
    });
    await profileRequest;

    expect(service.userProfileLoaded()).toBe(true);
  });

  it('should signIn and load profile cleanly', async () => {
    authApiMock.signInWithPassword.mockResolvedValue({
      data: { user: { id: 'u-1', email: 'admin@techvgi.com' } },
      error: null,
    });

    const result = await service.signIn(' admin@techvgi.com ', 'secret123');

    expect(result.success).toBe(true);
    expect(authApiMock.signInWithPassword).toHaveBeenCalledWith({
      email: 'admin@techvgi.com',
      password: 'secret123',
    });
    expect(service.isAuthenticated()).toBe(true);
    expect(service.isSuperAdmin()).toBe(true);
  });

  it('should clear session signals on signOut', async () => {
    service.currentUser.set({ id: 'u-1' } as any);
    await service.signOut();

    expect(authApiMock.signOut).toHaveBeenCalled();
    expect(service.currentUser()).toBeNull();
    expect(service.currentProfile()).toBeNull();
    expect(service.isAuthenticated()).toBe(false);
  });

  it('should request a password reset without checking whether the email is registered', async () => {
    const resetRes = await service.sendPasswordResetEmail(' viraj@techvgi.com ');
    expect(resetRes.success).toBe(true);
    expect(rpcMock).not.toHaveBeenCalled();
    expect(authApiMock.resetPasswordForEmail).toHaveBeenCalledWith(
      'viraj@techvgi.com',
      expect.any(Object)
    );
  });

  it('should return the same neutral result for an unknown account', async () => {
    authApiMock.resetPasswordForEmail.mockResolvedValueOnce({
      error: {
        status: 404,
        code: 'user_not_found',
        message: 'User not found',
      },
    });

    const resetRes = await service.sendPasswordResetEmail('missing@techvgi.com');

    expect(resetRes.success).toBe(true);
    expect(resetRes.error).toBeUndefined();
  });

  it('should update password', async () => {
    service.isRecoveryMode.set(true);
    const updateRes = await service.updatePassword('NewPass@123');
    expect(updateRes.success).toBe(true);
    expect(authApiMock.updateUser).toHaveBeenCalledWith({
      password: 'NewPass@123',
    });
    expect(service.isRecoveryMode()).toBe(false);
  });

  it('should derive user initials safely from first and last name', () => {
    expect(computeUserInitials('Sakshi Khankar')).toBe('SK');
    expect(computeUserInitials('Viraj Ashok Kale')).toBe('VK');
    expect(computeUserInitials('employee')).toBe('E');
    expect(computeUserInitials('   ')).toBe('U');

    service.currentUser.set({
      id: 'u-2',
      email: 'sakshik@techvgi.com',
      user_metadata: { full_name: 'Sakshi Khankar' },
    } as any);
    expect(service.userInitials()).toBe('SK');
  });
});
