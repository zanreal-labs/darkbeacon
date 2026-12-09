import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { Actor } from '@darkbeacon/core';
import { AlertPresets, Inbox, MapFcs } from '@darkbeacon/notifications';
import {
  AddMapFcRequest,
  DismissNotificationsRequest,
  MapFcSubjectKind,
  NativePushRequest,
  nestPath,
  PushSubscriptionRequest,
  routes,
  SaveAlertPresetRequest,
  SendAlertRequest,
  type AlertPresetDto,
  type MapFcDto,
  type NotificationDto,
  type NotificationsDto,
  type PushKeyDto,
} from '@darkbeacon/shared';
import { CurrentActor } from '../../platform/actor.js';
import { ZodPipe } from '../../platform/http.js';

const r = routes.notifications;

/**
 * The bell: notifications of my maps, alerts to a map and its ping presets, Web Push and the native
 * apps' APNs to my devices.
 */
@Controller()
export class NotificationsController {
  constructor(
    @Inject(Inbox) private readonly inbox: Inbox,
    @Inject(AlertPresets) private readonly presets: AlertPresets,
    @Inject(MapFcs) private readonly fcs: MapFcs,
  ) {}

  @Get(nestPath(r.fcs.path))
  listFcs(@CurrentActor() actor: Actor | null, @Param('mapId') mapId: string): Promise<MapFcDto[]> {
    return this.fcs.list(actor, mapId);
  }

  @Post(nestPath(r.addFc.path))
  addFc(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Body(new ZodPipe(AddMapFcRequest)) body: AddMapFcRequest,
  ): Promise<MapFcDto> {
    return this.fcs.add(actor, mapId, body);
  }

  @Delete(nestPath(r.removeFc.path))
  @HttpCode(204)
  removeFc(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Param('subjectKind', new ZodPipe(MapFcSubjectKind)) subjectKind: MapFcSubjectKind,
    @Param('subjectId') subjectId: string,
  ): Promise<void> {
    return this.fcs.remove(actor, mapId, subjectKind, subjectId);
  }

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

  @Post(nestPath(r.dismiss.path))
  @HttpCode(204)
  dismiss(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(DismissNotificationsRequest)) body: DismissNotificationsRequest,
  ): Promise<void> {
    return this.inbox.dismiss(actor, body.ids);
  }

  @Post(nestPath(r.restore.path))
  @HttpCode(204)
  restore(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(DismissNotificationsRequest)) body: DismissNotificationsRequest,
  ): Promise<void> {
    return this.inbox.restore(actor, body.ids);
  }

  @Delete(nestPath(r.retract.path))
  @HttpCode(204)
  retract(
    @CurrentActor() actor: Actor | null,
    @Param('mapId') mapId: string,
    @Param('notificationId') notificationId: string,
  ): Promise<void> {
    return this.inbox.retract(actor, mapId, notificationId);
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
    return { publicKey: this.inbox.publicKey(), native: this.inbox.nativePushOn() };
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

  @Put(nestPath(r.nativeSubscribe.path))
  @HttpCode(204)
  nativeSubscribe(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(NativePushRequest)) body: NativePushRequest,
  ): Promise<void> {
    return this.inbox.subscribeDevice(actor, body);
  }

  @Post(nestPath(r.nativeUnsubscribe.path))
  @HttpCode(204)
  nativeUnsubscribe(
    @CurrentActor() actor: Actor | null,
    @Body(new ZodPipe(NativePushRequest.pick({ token: true }))) body: { token: string },
  ): Promise<void> {
    return this.inbox.unsubscribeDevice(actor, body.token);
  }
}
