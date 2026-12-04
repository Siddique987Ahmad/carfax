import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';

afterEach(cleanup);

describe('ConfirmDialog', () => {
  it('can require a reason before confirming, and passes it on', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        trigger={<Button>Suspend</Button>}
        title="Suspend this garage?"
        destructive
        requireReason={{ label: 'Why?', minLength: 10 }}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Suspend' }));
    const confirm = screen.getByRole('button', { name: 'Confirm' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Why?'), { target: { value: 'too short' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Why?'), {
      target: { value: '  Fake odometer photos  ' },
    });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Fake odometer photos'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('stays open and shows the error when confirming fails', async () => {
    render(
      <ConfirmDialog
        trigger={<Button>Approve</Button>}
        title="Approve?"
        onConfirm={() => Promise.reject(new Error('The API said no'))}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'The API said no');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
