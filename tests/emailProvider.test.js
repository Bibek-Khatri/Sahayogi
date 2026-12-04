describe('email provider', () => {
  const load = (env) => {
    let provider;
    jest.isolateModules(() => {
      jest.doMock('../src/config/environment', () => ({ EMAIL_PROVIDER: 'brevo', EMAIL_API_KEY: 'k', EMAIL_FROM: 'from@x.com', EMAIL_FROM_NAME: 'Sahayogi', ...env }));
      provider = require('../src/providers/otp/email');
    });
    return provider;
  };
  afterEach(() => { jest.restoreAllMocks(); });

  test('brevo: posts to the Brevo API with the api-key header', async () => {
    const f = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true });
    await load({}).send('a@b.com', 'Subj', 'Body');
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init.headers['api-key']).toBe('k');
    expect(JSON.parse(init.body)).toMatchObject({ sender: { email: 'from@x.com' }, to: [{ email: 'a@b.com' }], subject: 'Subj', textContent: 'Body' });
  });

  test('resend: posts to the Resend API with a bearer token', async () => {
    const f = jest.spyOn(global, 'fetch').mockResolvedValue({ ok: true });
    await load({ EMAIL_PROVIDER: 'resend' }).send('a@b.com', 'Subj', 'Body');
    const [url, init] = f.mock.calls[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer k');
  });

  test('a provider failure becomes a 502 EMAIL_FAILED', async () => {
    jest.spyOn(global, 'fetch').mockResolvedValue({ ok: false, status: 401 });
    await expect(load({}).send('a@b.com', 'S', 'B')).rejects.toMatchObject({ status: 502, code: 'EMAIL_FAILED' });
  });
});
