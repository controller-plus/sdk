import {createRemoteHand, updateRemoteHand, centerRemoteHand, type RemoteHandState} from '@controller-plus/sdk/remote';
import type {ControlState, Vector3} from '@controller-plus/sdk';

let hand: RemoteHandState = createRemoteHand({hand: 'left', scale: 1.1});
const input: ControlState = {axes: [], buttons: [], motion: {orientation: [0, 0, 0, 1], gyro: [0, 0, 0], accel: [0, 0, 0]}};
hand = updateRemoteHand(hand, {input, time: 1000});
hand = centerRemoteHand(JSON.parse(JSON.stringify(hand)) as RemoteHandState);
const position: Vector3 = hand.phone;
const metres: number = position[1] + hand.deviation[0];
const still: boolean = hand.still;
// @ts-expect-error Only left and right are supported.
createRemoteHand({hand: 'other'});
// @ts-expect-error Samples use a host millisecond time, not a string.
updateRemoteHand(hand, {input, time: '1000'});
