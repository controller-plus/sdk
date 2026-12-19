mergeInto(LibraryManager.library, {
  $ControllerPlusSockets: { next: 1, sockets: {} },
  ControllerPlusConnect__deps: ['$ControllerPlusSockets'],
  ControllerPlusConnect: function(endpointPtr, objectPtr, helloPtr) {
    var endpoint=UTF8ToString(endpointPtr), objectName=UTF8ToString(objectPtr), hello=UTF8ToString(helloPtr);
    // objectName is the unique name of this connection's private receiver object (ControllerPlusWebGLReceiver), never a game object's own name.
    // Unity 2021.3 exposes SendMessage in plug-in scope; newer builds expose it on Module. Use whichever exists.
    var post=function(method,value){try{if(typeof SendMessage==='function')SendMessage(objectName,method,value);else if(typeof Module!=='undefined'&&typeof Module.SendMessage==='function')Module.SendMessage(objectName,method,value);}catch(error){}};
    var id=ControllerPlusSockets.next++, socket;
    try { socket=new WebSocket(endpoint); } catch(error) { return 0; }
    ControllerPlusSockets.sockets[id]=socket;
    socket.onopen=function(){socket.send(hello);};
    socket.onmessage=function(event){if(typeof event.data==='string'&&event.data.length<=262144)post('WebGLMessage',String(id)+'|'+event.data);};
    socket.onclose=function(){delete ControllerPlusSockets.sockets[id];post('WebGLClosed',String(id));};
    socket.onerror=function(){socket.close();};
    return id;
  },
  ControllerPlusSend__deps: ['$ControllerPlusSockets'],
  ControllerPlusSend: function(id,messagePtr,priority) {
    var s=ControllerPlusSockets.sockets[id];
    if(!s||s.readyState!==1)return 0;
    var message=UTF8ToString(messagePtr), bytes=new TextEncoder().encode(message).length;
    if(bytes>16384||s.bufferedAmount+bytes>(priority?262144:245760))return 0;
    try{s.send(message);return 1;}catch(error){s.close();return 0;}
  },
  ControllerPlusClose__deps: ['$ControllerPlusSockets'],
  ControllerPlusClose: function(id) { var s=ControllerPlusSockets.sockets[id];if(s){s.onclose=null;s.onmessage=null;s.onopen=null;s.onerror=null;s.close();delete ControllerPlusSockets.sockets[id];} }
});
