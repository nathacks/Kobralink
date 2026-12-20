import { type CreateShareLinkInput, createShareLinkSchema } from '@kobralink/shared';
import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Res } from '@nestjs/common';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';
import { serveSnapshot } from '../bridge/camera';
import { ZodPipe } from '../common/zod.pipe';
import { ShareService, sharedView } from './share.service';

@Controller('api/v1/printers/:id/shares')
export class ShareController {
    constructor(private readonly shares: ShareService) {}

    @Get()
    list(@Param('id') id: string) {
        return this.shares.list(id);
    }

    @Post()
    create(@Param('id') id: string, @Body(new ZodPipe(createShareLinkSchema)) body: CreateShareLinkInput) {
        return this.shares.create(id, { hours: body.hours, label: body.label ?? '' });
    }

    @Delete(':shareId')
    @HttpCode(204)
    async remove(@Param('id') id: string, @Param('shareId') shareId: string) {
        await this.shares.remove(id, shareId);
    }
}

@Controller('api/v1/share/:token')
@AllowAnonymous()
export class PublicShareController {
    constructor(private readonly shares: ShareService) {}

    @Get()
    @Header('cache-control', 'no-store')
    @Header('x-robots-tag', 'noindex')
    async view(@Param('token') token: string) {
        const { bridge, expiresAt } = await this.shares.resolve(token);
        return sharedView(bridge.config.name, bridge.snapshot(), expiresAt);
    }

    @Get('snapshot')
    async snapshot(@Param('token') token: string, @Res() res: Response) {
        const { bridge } = await this.shares.resolve(token);
        return serveSnapshot(bridge.camera, res);
    }
}
