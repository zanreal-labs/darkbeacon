import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { Actor } from '@darkbeacon/core';
import { AlertPresets, Inbox } from '@darkbeacon/notifications';
import {
  nestPath,
  PushSubscriptionRequest,
  routes,
  SaveAlertPresetRequest,
  SendAlertRequest,
  type AlertPresetDto,
  type NotificationDto,
  type NotificationsDto,
  type PushKeyDto,
} from '@darkbeacon/shared';
import { CurrentActor } from '../../platform/actor.js';
import { ZodPipe } from '../../platform/http.js';

const r = routes.notifications;

/** The bell: notifications of my maps, alerts to a map and its ping presets, Web Push to my devices. */
@Controller()
export class NotificationsController {
  constructor(
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(AlertPresets) private readonly presets: AlertPresets,
  ) {}

  @Get(nestPath(r.list.path))
  list(@CurrentActor() actor: Actor | null): Promise<NotificationsDto> {
    return this.inbox.list(actor);
  }

  @Post(nestPath(r.seen.path))
  @HttpCode(204)
  seen(@CurrentActor() actor: Actor | null): Promise<void> {
    return this.inbox.markSeen(actor);
  }

  @Post(nestPath(r.send.path))
  send(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Body(new ZodPipe(SendAlertRequest)) body: SendAlertRequest,
  ): Promise<NotificationDto> {
    return this.inbox.alert(actor, mapId, body);
  }

  @Get(nestPath(r.presets.path))
  listPresets(@CurrentActor() actor: Actor | null, @Param('mapId') mapId: string): Promise<AlertPresetDto[]> {
    return this.presets.list(actor, mapId);
  }

  @Post(nestPath(r.createPreset.path))
  createPreset(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Body(new ZodPipe(SaveAlertPresetRequest)) body: SaveAlertPresetRequest,
  ): Promise<AlertPresetDto> {
    return this.presets.create(actor, mapId, body);
  }

  @Put(nestPath(r.updatePreset.path))
  updatePreset(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Param('presetId') presetId: string,
    @Body(new ZodPipe(SaveAlertPresetRequest)) body: SaveAlertPresetRequest,
  ): Promise<AlertPresetDto> {
    return this.presets.update(actor, mapId, presetId, body);
  }

  @Delete(nestPath(r.removePreset.path))
  @HttpCode(204)
  removePreset(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Param('presetId') presetId: string,
  ): Promise<void> {
    return this.presets.remove(actor, mapId, presetId);
  }

  @Get(nestPath(r.pushKey.path))
  pushKey(): PushKeyDto {
    return { publicKey: this.inbox.publicKey() };
  }

  @Put(nestPath(r.subscribe.path))
  @HttpCode(204)
  subscribe(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(PushSubscriptionRequest)) body: PushSubscriptionRequest,
  ): Promise<void> {
    return this.inbox.subscribe(actor, body);
  }

  @Post(nestPath(r.unsubscribe.path))
  @HttpCode(204)
  unsubscribe(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(PushSubscriptionRequest.pick({ endpoint: true }))) body: { endpoint: string },
  ): Promise<void> {
    return this.inbox.unsubscribe(actor, body.endpoint);
  }
}
