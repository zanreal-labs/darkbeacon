import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put } from '@nestjs/common';
import type { Actor } from '@darkbeacon/core';
import { Inbox } from '@darkbeacon/notifications';
import {
  nestPath,
  PushSubscriptionRequest,
  routes,
  SendAlertRequest,
  type NotificationDto,
  type NotificationsDto,
  type PushKeyDto,
} from '@darkbeacon/shared';
import { CurrentActor } from '../../platform/actor.js';
import { ZodPipe } from '../../platform/http.js';

const r = routes.notifications;

/** The bell: notifications of my maps, alerts to a map, Web Push to my devices. */
@Controller()
export class NotificationsController {
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {}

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
