// Vendored from https://github.com/primus-labs/zktls-contracts (src/IPrimusZKTLS.sol), MIT.
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

struct Attestation {
    address recipient;
    AttNetworkRequest request;
    AttNetworkResponseResolve[] reponseResolve;
    string data;
    string attConditions;
    uint64 timestamp;
    string additionParams;
    Attestor[] attestors;
    bytes[] signatures;
}

struct AttNetworkRequest {
    string url;
    string header;
    string method;
    string body;
}

struct AttNetworkResponseResolve {
    string keyName;
    string parseType;
    string parsePath;
}

struct Attestor {
    address attestorAddr;
    string url;
}

interface IPrimusZKTLS {
    function verifyAttestation(Attestation calldata attestation) external view;
}
