import {mountPicker,SidePicker, type PickerDevice} from "@controller-plus/sdk/picker";
import type {RelayRoom} from "@controller-plus/sdk/relay-host";
declare const room:RelayRoom;
const p=mountPicker(document.body,{room,onPlay:state=>state.input(0)});
const selected:PickerDevice|null=p.get(0);
p.swap();p.reopen();p.destroy();
new SidePicker({keyboard:false}).join({id:"pad",name:"Stick",source:"gamepad"});
