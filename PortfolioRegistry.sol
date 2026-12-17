// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

contract PortfolioRegistry {
    struct Record { address owner; string cid; uint64 createdAt; address issuer; bool revoked; }
    address public admin;
    mapping(address => bool) public isIssuer;
    mapping(bytes32 => Record) private records;

    event Registered(address indexed owner, bytes32 indexed key, string cid);
    event Endorsed(bytes32 indexed key, address indexed issuer);
    event Revoked(bytes32 indexed key);

    constructor() { admin = msg.sender; }

    function setIssuer(address a, bool ok) external {
        require(msg.sender == admin, "only admin");
        isIssuer[a] = ok;
    }
    function register(string calldata cid) external {
        bytes32 key = keccak256(bytes(cid));
        require(records[key].createdAt == 0, "already registered");
        records[key] = Record(msg.sender, cid, uint64(block.timestamp), address(0), false);
        emit Registered(msg.sender, key, cid);
    }
    function endorse(string calldata cid) external {
        require(isIssuer[msg.sender], "not issuer");
        bytes32 key = keccak256(bytes(cid));
        Record storage r = records[key];
        require(r.createdAt != 0 && !r.revoked, "invalid record");
        r.issuer = msg.sender;
        emit Endorsed(key, msg.sender);
    }
    function revoke(string calldata cid) external {
        bytes32 key = keccak256(bytes(cid));
        Record storage r = records[key];
        require(r.createdAt != 0, "invalid record");
        require(msg.sender == r.owner || msg.sender == r.issuer, "forbidden");
        r.revoked = true;
        emit Revoked(key);
    }
    function verify(string calldata cid) external view returns (Record memory) {
        return records[keccak256(bytes(cid))];
    }
}
