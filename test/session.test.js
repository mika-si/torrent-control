import sinon from 'sinon';
import {withSession} from '../src/session.js';
import QBittorrent from '../src/lib/qbittorrent.js';

describe('Background sessions', () => {
    let clock, login, logout;
    const settings = {hostname: 'https://example.test:8080/', application: 'qbittorrent'};

    beforeEach(() => {
        clock = sinon.useFakeTimers();
        login = sinon.stub(QBittorrent.prototype, 'logIn').resolves();
        logout = sinon.stub(QBittorrent.prototype, 'logOut').resolves();
    });

    it('queues a burst and resets the idle timeout after the last add', async () => {
        const slow = sinon.promise();
        const add = sinon.stub().resolves();
        add.onFirstCall().returns(slow);
        const burst = Array.from({length: 10}, () => withSession(settings, add));
        await clock.tickAsync(12000);
        expect(add.callCount).to.equal(1);
        expect(logout.called).to.equal(false);
        slow.resolve();
        await Promise.all(burst);
        await clock.tickAsync(9999);
        await withSession(settings, add);
        await clock.tickAsync(9999);
        expect(add.callCount).to.equal(11);
        expect(login.callCount).to.equal(1);
        expect(logout.called).to.equal(false);
        await clock.tickAsync(1);
        expect(logout.callCount).to.equal(1);
    });

    it('waits for logout before starting another login', async () => {
        const closing = sinon.promise();
        logout.onFirstCall().returns(closing);
        await withSession(settings, () => {});
        await clock.tickAsync(10000);
        const next = withSession(settings, () => {});
        await clock.tickAsync(1);
        expect(login.callCount).to.equal(1);
        closing.resolve();
        await next;
        expect(login.callCount).to.equal(2);
        await clock.tickAsync(10000);
    });

    it('recovers after a failed add and isolates profiles on the same host', async () => {
        const fail = new Error('failed');
        const results = await Promise.allSettled([
            withSession(settings, () => { throw fail; }),
            withSession(settings, () => 'ok'),
            withSession({...settings, hostname: 'https://example.test:9090/'}, () => 'other'),
        ]);
        expect(results[0].reason).to.equal(fail);
        expect(results[1].value).to.equal('ok');
        expect(results[2].value).to.equal('other');
        expect(login.callCount).to.equal(3);
        expect(logout.callCount).to.equal(2);
        await clock.tickAsync(10000);
        expect(logout.callCount).to.equal(3);
    });
});
