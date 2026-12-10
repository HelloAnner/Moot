'use client';
import React from 'react';
import { Key, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { SelectGroup, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useT } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { DEVICE_KEY, KEEP_CURRENT, NO_ACCESS, SIGN_IN, type AgentSetupProps } from './agent-setup-types';
import { OptionalCredentialFields } from './agent-setup-credentials';
import type { AgentSetupForm } from './use-agent-setup-form';

/** Bring-your-own-provider: credentials stored on the device. */
export function ByokSection({ form, node, editAgent }: { form: AgentSetupForm } & Pick<AgentSetupProps, 'node' | 'editAgent'>) {
  const t = useT();
  const { isEdit, selected, selectedEntry, selectedStatus, editOnKey, creds: c, runtimeByType, detecting, reDetect } = form;
  const label = selectedEntry?.label || selected || '';
  const reDetectButton = (
    <Button variant="link" size="xs" className="h-auto px-0" onClick={reDetect} disabled={detecting}>
      <RefreshCw data-icon="inline-start" className={cn(detecting && 'animate-spin')} />
      {detecting ? t('connect.nodeDetecting') : t('connect.nodeReDetect')}
    </Button>
  );
  const pickCredential = (v: string) => {
    c.setSignInPick(v === SIGN_IN);
    c.setUseDeviceKey(v === DEVICE_KEY);
    c.setCredsTouched(true);
    if (v === KEEP_CURRENT) {
      c.setKeepCurrent(true);
      form.setModel(editAgent?.model ?? '');
      return;
    }
    c.setKeepCurrent(false);
    form.setModel('');
  };
  return (
    // A neutral bordered group inside the config card, titled like a field
    // legend — no tinted fill, no tiny bold caption.
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-sm font-medium">
          <Key className="size-4 text-muted-foreground" />{t('connect.byokTitle')}
          {c.keyOnly && <span data-testid="agent-setup-title-required" className="text-destructive">*</span>}
        </span>
      </div>

      <div ref={c.credsFieldRef} className="flex flex-col gap-2">
        <Select
          value={c.keepCurrent ? KEEP_CURRENT : c.onSignIn ? SIGN_IN : c.onDeviceKey ? DEVICE_KEY : NO_ACCESS}
          onValueChange={pickCredential}
        >
          <SelectTrigger aria-label={t('connect.byokTitle')} className="h-10 min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>{editOnKey && (
              <SelectItem value={KEEP_CURRENT}>
                {c.currentKeyDetail
                  ? t('connect.byokKeepCurrent', { detail: c.currentKeyDetail })
                  : t('connect.byokKeepCurrentPlain')}
              </SelectItem>
            )}
            {/* Nothing picked yet: a key-only type cannot be added on it. */}
            <SelectItem value={NO_ACCESS}>
              {c.keyOnly ? t('connect.byokPickKey') : t('connect.byokPickCredential')}
            </SelectItem>
            {c.signInOffered && (
              <SelectItem value={SIGN_IN}>{t('connect.byokDeviceSignIn', { command: c.deviceLoginCommand })}</SelectItem>
            )}
            {c.deviceKeyOffered && (
              <SelectItem value={DEVICE_KEY}>{t('connect.byokDeviceKey')}</SelectItem>
            )}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {/* A key-only type with no key. Re-detect brings in a key set
          up on the device meanwhile. */}
      {c.keyMissing && (
        <p
          data-testid="agent-setup-creds-required"
          role={c.credsError ? 'alert' : undefined}
          className={cn('text-xs', c.credsError ? 'font-medium text-destructive' : 'text-muted-foreground')}
        >
          {t('connect.byokKeyRequired', { label })}
          {!c.deviceKeyOffered && selectedStatus !== 'not_installed' && (
            <>{' '}{t('connect.byokKeyAddedOnDevice')}{' '}{reDetectButton}</>
          )}
        </p>
      )}
      {/* A sign-in the device did not confirm. Adding first points
          here, then lets it through as "Add anyway"; editing only
          warns. Re-detect is the way back for someone who just
          signed in. */}
      {c.signInUnconfirmed && (
        <p
          data-testid="agent-setup-not-signed-in"
          role={c.credsError ? 'alert' : undefined}
          className={cn('text-xs', c.credsError ? 'font-medium text-destructive' : 'text-warning')}
        >
          {t(isEdit ? 'connect.byokNotSignedInHint' : 'connect.byokNotSignedInRequired')}{' '}
          {reDetectButton}
        </p>
      )}
      {c.onDeviceKey && (
        <p data-testid="agent-setup-device-key-hint" className="text-xs text-muted-foreground">
          {t('connect.byokDeviceKeyHint', { label, device: node.name || node.hostname || '' })}
        </p>
      )}

      {/* Which credential the agent will run on, in words: the select
          alone did not say that "sign in on the device" means this
          CLI's own account and never a key saved on the device. */}
      {c.signInChosen && (
        <p data-testid="agent-setup-signin-hint" className="text-xs text-muted-foreground">
          {t('connect.byokDeviceSignInHint', { label, command: (selected && runtimeByType[selected]?.loginCommand) || c.loginCommand })}
          {isEdit && editOnKey && <> {t('connect.byokSwitchToSignInHint')}</>}
        </p>
      )}
      {c.keepCurrent && (
        <Field>
          <FieldLabel>{t('connect.nodeAgentModelOptional')}</FieldLabel>
          <Input
            aria-label={t('connect.nodeModel')}
            value={form.model}
            onChange={(e) => form.setModel(e.target.value)}
            placeholder={t('connect.nodeAgentModelOptional')}
            className="h-10 font-mono text-sm"
          />
          <FieldDescription>{t('connect.byokKeepCurrentModelHint')}</FieldDescription>
        </Field>
      )}

      {!c.keepCurrent && <OptionalCredentialFields form={form} editAgent={editAgent} />}
    </div>
  );
}
