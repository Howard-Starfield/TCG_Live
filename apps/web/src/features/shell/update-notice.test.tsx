import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { renderConsole, sessionFixture } from '../../app/testing';
import { json } from '../../data/test/fakes';

it('offers the release and waits for consent before installing for the next launch', async () => {
  const user = userEvent.setup();
  const offer = { current: '1.0.0', version: '1.1.0', state: 'available' };
  const { server } = renderConsole({ setup: server => {
    server.always('GET /session', () => json(200, { ...sessionFixture, portable: true }));
    server.always('POST /portable/restart', () => json(200, {}));
    server.always('GET /portable/update', () => json(200, offer));
    server.always('POST /portable/update', () => json(200, { ...offer, state: 'installed' }));
  } });
  expect(await screen.findByText('New version available')).toBeVisible();
  expect(server.callsTo('POST /portable/update')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Install update' }));
  expect(await screen.findByText('Update installed')).toBeVisible();
  expect(server.callsTo('POST /portable/restart')).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Restart and reopen dashboard' }));
  expect(server.callsTo('POST /portable/restart')[0]?.body).toEqual({ version: '1.1.0' });
  expect(server.callsTo('POST /portable/update')[0]?.body).toEqual({ version: '1.1.0' });
});
